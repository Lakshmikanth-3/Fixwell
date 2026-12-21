import { type FormEvent, useEffect, useState } from "react";

import { parseUnits, pnl, Side, Status } from "@fixwell/client";
import { calendarFile } from "./alerts.ts";
import { download } from "./csv.ts";
import { client, signerFor } from "./session.ts";
import { type Holder, useApp, useNow } from "./state.ts";
import type { Entry } from "./steps.ts";
import {
  amount,
  Badge,
  eur,
  rate,
  relative,
  sideVerb,
  Signed,
  Stat,
  STATUS,
  Time,
  usd,
} from "./ui.tsx";
import { Lifecycle, MarginHealth } from "./visuals.tsx";

type Props = Entry & { holder: Holder };

export function OpenForward(props: Props) {
  const { id, forward, side } = props;
  const { market } = useApp();
  const now = useNow();
  const { config, price } = market;
  const { terms, fixing, status } = forward;
  const buys = side === Side.Buyer;
  const leg = buys ? forward.buyer : forward.seller;
  const other = buys ? forward.seller : forward.buyer;
  const fixed = fixing[0]?.price.rate;
  const reference = fixed ?? price?.rate;
  const gain = reference && pnl(side, terms.notional, terms.rate, reference);
  // From the fixing time on there are no margin calls.
  const margined = status === Status.Active && now < Number(terms.fixing_time);
  const share = (bps: number) => (forward.usdc_amount * BigInt(bps)) / 10_000n;
  return (
    <article>
      <header>
        <div>
          <h3>
            Forward {id.toString()}
            <Badge tone={STATUS[status].tone}>{STATUS[status].text}</Badge>
            <Badge tone="quiet">You {sideVerb(side).toLowerCase()} euros</Badge>
          </h3>
          <p>
            {eur(terms.notional)} for {usd(forward.usdc_amount)} at {rate(terms.rate)}
          </p>
        </div>
        <div className="when">
          <span className="label">Fixing</span>
          <strong>
            <Time seconds={terms.fixing_time} />
          </strong>
          <small>{relative(Number(terms.fixing_time), now)}</small>
        </div>
      </header>
      <div className="stats">
        <Stat
          label={fixed === undefined ? "Gain against spot" : "Gain against fixing"}
          note={reference === undefined ? "No price right now" : `USDC, at ${rate(reference)}`}
        >
          {gain === undefined ? "–" : <Signed value={gain} />}
        </Stat>
        <Stat label="You deliver" note={buys ? "USDC" : "EURC"}>
          {amount(buys ? forward.usdc_amount : terms.notional)}
        </Stat>
        <Stat label="Your margin" note="USDC posted">
          {amount(leg.margin)}
        </Stat>
        <Stat label="Their margin" note={other.account === 0n ? "Nobody yet" : "USDC posted"}>
          {amount(other.margin)}
        </Stat>
      </div>
      {margined && gain !== undefined && (
        <MarginHealth
          equity={leg.margin + (gain < 0n ? gain : 0n)}
          maintenance={share(config.maintenance_margin_bps)}
          initial={share(config.initial_margin_bps)}
        />
      )}
      <Lifecycle forward={forward} />
      <div className="next">
        <NextStep {...props} />
      </div>
      <footer>
        <a href={`#/proof/${id}`}>Full record and transactions</a>
        {status !== Status.Offered && (
          <button
            type="button"
            className="plain"
            onClick={() =>
              download(
                `fixwell-forward-${id}.ics`,
                calendarFile(id, forward, `${location.origin}${location.pathname}#/proof/${id}`),
                "text/calendar",
              )
            }
          >
            Add to calendar
          </button>
        )}
      </footer>
    </article>
  );
}

/** Says what happens next and offers the one action that fits. */
function NextStep(props: Props) {
  const { id, forward, side, holder } = props;
  const { market, busy, run } = useApp();
  const now = useNow();
  const signer = signerFor(holder.session);
  const { key, id: account } = holder;
  const { terms, status } = forward;
  const fixFrom = Number(terms.fixing_time + market.config.fix_delay);
  const fixUntil = Number(terms.fixing_time + market.config.fix_window);
  const deliverBy = Number(terms.deliver_by);
  const [leg, other] =
    side === Side.Buyer ? [forward.buyer, forward.seller] : [forward.seller, forward.buyer];

  if (status === Status.Offered) {
    const expired = now >= Number(terms.offer_expiry);
    return (
      <>
        <p>
          {expired
            ? "Nobody accepted in time. Cancel to free your margin."
            : "Waiting for somebody to accept."}
        </p>
        <button
          type="button"
          className="plain"
          disabled={busy || !key}
          onClick={() =>
            void run("Cancelling the offer", "Offer cancelled", () =>
              client.cancel(signer, key!, account, id),
            )
          }
        >
          Cancel offer
        </button>
      </>
    );
  }

  if (now > deliverBy) {
    return (
      <>
        <p>
          {leg.delivered
            ? "The other side did not deliver. Close out to get your money back with compensation."
            : "The delivery deadline has passed. Anybody can close this out."}
        </p>
        <button
          type="button"
          disabled={busy}
          onClick={() =>
            void run("Closing out", "Forward closed out", () => client.closeOut(signer, id))
          }
        >
          Close out
        </button>
      </>
    );
  }

  if (status === Status.Active) {
    if (now < Number(terms.fixing_time)) return <Margin {...props} />;
    if (now < fixFrom) {
      return (
        <p>
          The fixing time has passed. The price feeds get a moment to publish, then the rate can be
          recorded {relative(fixFrom, now)}.
        </p>
      );
    }
    if (now <= fixUntil) {
      return (
        <>
          <p>The rate as of the fixing time can be recorded. It is the same whoever does it.</p>
          {holder.session.secret && <AutoFix id={id} record={() => client.fix(signer, id)} />}
          {/* A demo company records the fixing on its own; the button is for wallets, or a retry. */}
          {(!holder.session.secret || (autoFixed.has(id) && !busy)) && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                void run("Recording the fixing", "Fixing recorded", () => client.fix(signer, id))
              }
            >
              Record fixing
            </button>
          )}
        </>
      );
    }
  }

  if (leg.delivered) {
    return (
      <p>
        You have delivered. Waiting for the other side, whose deadline is {relative(deliverBy, now)}
        .
      </p>
    );
  }

  const due = side === Side.Buyer ? usd(forward.usdc_amount) : eur(terms.notional);
  const short =
    side === Side.Buyer
      ? holder.balance.usdc < forward.usdc_amount
      : holder.balance.eurc < terms.notional;
  // Delivery without a fixing is signed for rate 0.
  const fixingRate = forward.fixing[0]?.price.rate ?? 0n;
  const deliver = () =>
    run(
      "Delivering",
      other.delivered ? "Both sides delivered, the forward is settled" : "You have delivered",
      () =>
        client.deliver(signer, {
          account,
          id,
          fixing_rate: fixingRate,
          proof: client.signDelivery(key!, account, id, fixingRate),
        }),
    );
  return (
    <>
      {other.delivered && (
        <p className="good">The other side has delivered. Yours settles the forward.</p>
      )}
      <p>
        {short
          ? "Your free balance does not cover this delivery. Deposit more first."
          : `Deliver ${due} with your ML-DSA signature. The deadline is ${relative(deliverBy, now)}.`}
      </p>
      <button type="button" disabled={busy || !key || short} onClick={() => void deliver()}>
        Deliver
      </button>
    </>
  );
}

function Margin({ id, forward, side, holder }: Props) {
  const { busy, run } = useApp();
  const now = useNow();
  const [added, setAdded] = useState("");
  const signer = signerFor(holder.session);
  const call = forward.margin_call[0];
  const topUp = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run("Adding margin", "Margin added", async () =>
      client.topUp(signer, holder.key!, holder.id, id, parseUnits(added)),
    );
    if (ok) setAdded("");
  };
  return (
    <>
      <p>Your rate is locked. Fixing {relative(Number(forward.terms.fixing_time), now)}.</p>
      {call && (
        <p className={call.side === side ? "warning" : undefined}>
          Margin call on {call.side === side ? "you" : "the other side"}: {usd(call.amount)}, due{" "}
          {relative(Number(call.deadline), now)}.
        </p>
      )}
      {call && now > Number(call.deadline) && (
        <p>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void run("Liquidating", "Forward liquidated", () => client.liquidate(signer, id))
            }
          >
            Liquidate
          </button>
        </p>
      )}
      <form className="inline" onSubmit={(e) => void topUp(e)}>
        <input
          aria-label="USDC margin to add"
          inputMode="decimal"
          required
          value={added}
          onChange={(e) => setAdded(e.target.value)}
        />
        <button type="submit" className="plain" disabled={busy || !holder.key}>
          Add margin
        </button>
        <button
          type="button"
          className="plain"
          disabled={busy}
          onClick={() =>
            void run("Checking margin", "Margin checked by the contract", () =>
              client.mark(signer, id),
            )
          }
        >
          Check margin
        </button>
      </form>
    </>
  );
}

/** Forwards this page has already tried to fix, so a re-render does not try again. */
const autoFixed = new Set<bigint>();

/**
 * Demo companies sign without a wallet prompt, so their page records the fixing
 * as soon as it can. A wallet user presses the button, or the keeper does it.
 */
function AutoFix({ id, record }: { id: bigint; record: () => Promise<{ hash?: string }> }) {
  const { busy, run } = useApp();
  useEffect(() => {
    if (busy || autoFixed.has(id)) return;
    autoFixed.add(id);
    void run("Recording the fixing automatically", "Fixing recorded", record);
  }, [busy, id, record, run]);
  return null;
}
