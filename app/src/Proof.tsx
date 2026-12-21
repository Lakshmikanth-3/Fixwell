import { useEffect, useState } from "react";

import {
  type ChainEvent,
  type Forward,
  forwardHistory,
  type LedgerClose,
  ledgerClose,
  ONE,
  pnl,
  Side,
  Status,
} from "@fixwell/client";
import { Quotes } from "./PriceGuard.tsx";
import { client, net } from "./session.ts";
import { useApp } from "./state.ts";
import { ageAt, Badge, eur, PageTitle, rate, Signed, STATUS, Time, TxLink, usd } from "./ui.tsx";
import { Lifecycle, QuoteSpread } from "./visuals.tsx";
import { errorText } from "./errors.ts";

type Loaded<T> = { value: T } | { error: string } | undefined;

/** Reads once per `key`; nothing while `key` is undefined. */
function useLoaded<T>(key: string | undefined, read: () => Promise<T>): Loaded<T> {
  const [state, setState] = useState<Loaded<T>>();
  useEffect(() => {
    if (key === undefined) return;
    let current = true;
    read().then(
      (value) => current && setState({ value }),
      (e: unknown) => current && setState({ error: errorText(e) }),
    );
    return () => {
      current = false;
    };
    // `read` only depends on what `key` names.
  }, [key]);
  return state;
}

/** Everything needed to check one forward, read from the chain. */
export function Proof({ id }: { id: bigint }) {
  const { market } = useApp();
  const forward = market.forwards.find((f) => f.id === id)?.forward;
  if (!forward) return <p className="empty">There is no forward {id.toString()}.</p>;
  const status = STATUS[forward.status];
  return (
    <>
      <PageTitle
        title={
          <>
            Forward {id.toString()} <Badge tone={status.tone}>{status.text}</Badge>
          </>
        }
      >
        Everything needed to check this trade, read from the chain.
      </PageTitle>
      <div className="box">
        <Lifecycle forward={forward} />
      </div>
      <div className="columns">
        <Agreement forward={forward} />
        <FixingRecord forward={forward} />
      </div>
      <Transactions id={id} forward={forward} />
    </>
  );
}

function Agreement({ forward }: { forward: Forward }) {
  const { terms, buyer, seller } = forward;
  const party = (account: bigint) => (account === 0n ? "Nobody yet" : `Account ${account}`);
  // What the euros cost at the fixing rate, against the locked price.
  const fixing = forward.fixing[0];
  const atFixing = fixing ? (terms.notional * fixing.price.rate) / ONE : 0n;
  const buyerGain = fixing ? pnl(Side.Buyer, terms.notional, terms.rate, fixing.price.rate) : 0n;
  return (
    <section className="box">
      <h2>Agreement</h2>
      <dl>
        <dt>Euro buyer</dt>
        <dd>
          {party(buyer.account)} pays {usd(forward.usdc_amount)}
        </dd>
        <dt>Euro seller</dt>
        <dd>
          {party(seller.account)} pays {eur(terms.notional)}
        </dd>
        <dt>Agreed rate</dt>
        <dd>{rate(terms.rate)}</dd>
        <dt>Fixing time</dt>
        <dd>
          <Time seconds={terms.fixing_time} />
        </dd>
        <dt>Deliver by</dt>
        <dd>
          <Time seconds={terms.deliver_by} />
        </dd>
        {fixing && (
          <>
            <dt>At the fixing rate</dt>
            <dd>
              {eur(terms.notional)} would have cost {usd(atFixing)}
            </dd>
            <dt>The lock made</dt>
            <dd>
              The buyer <Signed value={buyerGain} />, the seller <Signed value={-buyerGain} />
            </dd>
          </>
        )}
      </dl>
    </section>
  );
}

function FixingRecord({ forward }: { forward: Forward }) {
  const { market } = useApp();
  const fixing = forward.fixing[0];
  const close = useLoaded<LedgerClose>(fixing?.ledger.toString(), () =>
    ledgerClose(net, fixing!.ledger),
  );
  if (!fixing) {
    const pending = forward.status === Status.Offered || forward.status === Status.Active;
    return (
      <section className="box">
        <h2>Fixing</h2>
        <p className="empty">
          {pending ? "Not recorded yet." : "This forward ended without a fixing."}
        </p>
      </section>
    );
  }
  return (
    <section className="box">
      <h2>Fixing</h2>
      <QuoteSpread price={fixing.price} bandBps={market.config.guard.max_deviation_bps} />
      <Quotes
        price={fixing.price}
        age={(q) => ageAt(q.timestamp, fixing.price.as_of)}
        sources={market.config.guard.sources}
      />
      <p className="hint">
        Ages count back from the fixing time. Later prices are ignored, so the result does not
        depend on who recorded it, or when.
      </p>
      <dl>
        <dt>Recorded in ledger</dt>
        <dd>
          <a href={`${net.explorerUrl}/ledger/${fixing.ledger}`} target="_blank" rel="noreferrer">
            {fixing.ledger}
          </a>
        </dd>
        <dt>Ledger closed at</dt>
        <dd>
          {close === undefined ? (
            "Reading the header…"
          ) : "error" in close ? (
            close.error
          ) : (
            <code>
              {new Date(Number(close.value.closeTimeMs))
                .toISOString()
                .replace("T", " ")
                .replace("Z", " UTC")}
            </code>
          )}
        </dd>
        {close && "value" in close && (
          <>
            <dt>Header hash</dt>
            <dd title={close.value.hash}>
              <code>{close.value.hash.slice(0, 12)}…</code>{" "}
              <Badge tone="good">Recomputed here</Badge>
            </dd>
          </>
        )}
      </dl>
    </section>
  );
}

function Transactions({ id, forward }: { id: bigint; forward: Forward }) {
  // Anything that changes the forward adds an event.
  const version = [
    id,
    forward.status,
    forward.buyer.margin,
    forward.seller.margin,
    forward.buyer.delivered,
    forward.seller.delivered,
    forward.margin_call.length,
  ].join();
  const history = useLoaded<ChainEvent[]>(version, () => forwardHistory(client, id));
  return (
    <section className="box">
      <h2>Transactions</h2>
      {history === undefined ? (
        <p className="empty">Reading events…</p>
      ) : "error" in history ? (
        <p className="warning">{history.error}</p>
      ) : history.value.length === 0 ? (
        <p className="empty">
          The RPC keeps events for about a week, and these are older. The record above is contract
          state.
        </p>
      ) : (
        <ol className="timeline">
          {history.value.map((e) => (
            <li key={e.id}>
              <time dateTime={e.at}>{new Date(e.at).toLocaleString()}</time>
              <span>{describe(e)}</span>
              <TxLink hash={e.tx} />
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function describe(event: ChainEvent): string {
  const value = event.value as {
    status: Status;
    side: Side;
    to: Side;
    amount: bigint;
    rate: bigint;
  };
  const name = (side: Side) => (side === Side.Buyer ? "Euro buyer" : "Euro seller");
  switch (event.topics[0]) {
    case "forward_status":
      return STATUS[value.status].text;
    case "fixed":
      return `Rate fixed at ${rate(value.rate)}`;
    case "delivered":
      return `${name(value.side)} delivered, with an ML-DSA signature`;
    case "margin_called":
      return `Margin call on the ${name(value.side).toLowerCase()} for ${usd(value.amount)}`;
    case "margin_added":
      return `${name(value.side)} added ${usd(value.amount)} margin`;
    case "margin_paid":
      return `${name(value.to)} received ${usd(value.amount)} from the other side's margin`;
    default:
      return String(event.topics[0]);
  }
}
