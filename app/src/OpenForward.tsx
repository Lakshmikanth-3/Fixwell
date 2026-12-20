import { type FormEvent, useState } from "react";

import { parseUnits, pnl, Side, Status } from "@fixwell/client";
import type { Entry } from "./Dashboard.tsx";
import { client, signerFor } from "./session.ts";
import { type Holder, useApp, useNow } from "./state.ts";
import { Badge, eur, rate, relative, sideVerb, Signed, STATUS, Time, usd } from "./ui.tsx";

type Props = Entry & { holder: Holder };

export function OpenForward(props: Props) {
  const { id, forward, side } = props;
  const { market } = useApp();
  const { terms, fixing, status } = forward;
  const fixed = fixing[0]?.price.rate;
  const reference = fixed ?? market.price?.rate;
  const dollars = usd(forward.usdc_amount);
  const euros = eur(terms.notional);
  return (
    <article>
      <header>
        <h3>
          {sideVerb(side)} {euros} at {rate(terms.rate)}
        </h3>
        <Badge tone={STATUS[status].tone}>{STATUS[status].text}</Badge>
      </header>
      <dl>
        <dt>You deliver</dt>
        <dd>{side === Side.Buyer ? dollars : euros}</dd>
        <dt>You receive</dt>
        <dd>{side === Side.Buyer ? euros : dollars}</dd>
        <dt>Fixing time</dt>
        <dd>
          <Time seconds={terms.fixing_time} />
        </dd>
        <dt>Deliver by</dt>
        <dd>
          <Time seconds={terms.deliver_by} />
        </dd>
        {status !== Status.Offered && reference !== undefined && (
          <>
            <dt>
              Against {fixed === undefined ? "spot" : "fixing"} {rate(reference)}
            </dt>
            <dd>
              <Signed value={pnl(side, terms.notional, terms.rate, reference)} />
            </dd>
          </>
        )}
      </dl>
      <div className="next">
        <NextStep {...props} />
      </div>
      <footer>
        <a href={`#/proof/${id}`}>Full record of forward {id.toString()}</a>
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
  const leg = side === Side.Buyer ? forward.buyer : forward.seller;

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
          onClick={() => void run("Cancelling", () => client.cancel(signer, key!, account, id))}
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
          onClick={() => void run("Closing out", () => client.closeOut(signer, id))}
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
          <button
            type="button"
            disabled={busy}
            onClick={() => void run("Recording the fixing", () => client.fix(signer, id))}
          >
            Record fixing
          </button>
        </>
      );
    }
  }

  if (leg.delivered) {
    return <p>You have delivered. The other side&apos;s deadline is {relative(deliverBy, now)}.</p>;
  }

  const short =
    side === Side.Buyer
      ? holder.balance.usdc < forward.usdc_amount
      : holder.balance.eurc < terms.notional;
  // Delivery without a fixing is signed for rate 0.
  const fixingRate = forward.fixing[0]?.price.rate ?? 0n;
  const deliver = () =>
    run("Delivering", () =>
      client.deliver(signer, {
        account,
        id,
        fixing_rate: fixingRate,
        proof: client.signDelivery(key!, account, id, fixingRate),
      }),
    );
  return (
    <>
      <p>
        {short
          ? "Your free balance does not cover this delivery. Deposit more first."
          : `Deliver with your ML-DSA signature. The deadline is ${relative(deliverBy, now)}.`}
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
  const [amount, setAmount] = useState("");
  const signer = signerFor(holder.session);
  const call = forward.margin_call[0];
  const topUp = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run("Adding margin", async () =>
      client.topUp(signer, holder.key!, holder.id, id, parseUnits(amount)),
    );
    if (ok) setAmount("");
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
            onClick={() => void run("Liquidating", () => client.liquidate(signer, id))}
          >
            Liquidate
          </button>
        </p>
      )}
      <form className="inline" onSubmit={(e) => void topUp(e)}>
        <input
          aria-label="USDC margin to add"
          inputMode="decimal"
          placeholder="USDC"
          required
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        <button type="submit" className="plain" disabled={busy || !holder.key}>
          Add margin
        </button>
        <button
          type="button"
          className="plain"
          disabled={busy}
          onClick={() => void run("Checking margin", () => client.mark(signer, id))}
        >
          Check margin
        </button>
      </form>
    </>
  );
}
