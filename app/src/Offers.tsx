import { type FormEvent, useState } from "react";

import { type Forward, ONE, parseUnits, pnl, Side, Status, type Terms } from "@fixwell/client";
import { client, signerFor } from "./session.ts";
import { type Holder, useApp, useNow } from "./state.ts";
import { eur, Field, rate, relative, sideVerb, Signed, Time, usd } from "./ui.tsx";

export function Offers() {
  const { market, holder } = useApp();
  const now = useNow();
  const offers = market.forwards.filter(
    ({ forward: f }) => f.status === Status.Offered && Number(f.terms.offer_expiry) > now,
  );
  return (
    <div className="columns">
      <section>
        <h2>Open offers</h2>
        {offers.length === 0 ? (
          <p className="empty">No offers right now.</p>
        ) : (
          <div className="cards">
            {offers.map(({ id, forward }) => (
              <Offer key={id} id={id} forward={forward} now={now} />
            ))}
          </div>
        )}
      </section>
      <section>
        <h2>Make an offer</h2>
        {holder ? (
          <NewOffer key={holder.id} holder={holder} />
        ) : (
          <p className="empty">
            <a href="#/">Open an account</a> first.
          </p>
        )}
      </section>
    </div>
  );
}

function Offer({ id, forward, now }: { id: bigint; forward: Forward; now: number }) {
  const { market, holder, busy, run } = useApp();
  const { terms } = forward;
  const makerBuys = terms.maker_side === Side.Buyer;
  const side = makerBuys ? Side.Seller : Side.Buyer;
  const maker = makerBuys ? forward.buyer : forward.seller;
  const taker = terms.taker ?? undefined;
  const spot = market.price?.rate;

  const accept = async () => {
    if (!holder?.key) return;
    const { session, key, id: account } = holder;
    const ok = await run("Accepting", () =>
      client.accept(signerFor(session), key, account, id, terms),
    );
    if (ok) location.hash = "#/";
  };

  return (
    <article>
      <header>
        <h3>
          You {sideVerb(side).toLowerCase()} {eur(terms.notional)} at {rate(terms.rate)}
        </h3>
      </header>
      <dl>
        <dt>{side === Side.Buyer ? "You pay" : "You receive"}</dt>
        <dd>{usd(forward.usdc_amount)}</dd>
        <dt>Margin you post</dt>
        <dd>{usd(maker.margin)}</dd>
        <dt>Fixing time</dt>
        <dd>
          <Time seconds={terms.fixing_time} />
        </dd>
        <dt>Deliver by</dt>
        <dd>
          <Time seconds={terms.deliver_by} />
        </dd>
        {spot !== undefined && (
          <>
            <dt>Against spot {rate(spot)}</dt>
            <dd>
              <Signed value={pnl(side, terms.notional, terms.rate, spot)} />
            </dd>
          </>
        )}
      </dl>
      <div className="next">
        <p>Offer ends {relative(Number(terms.offer_expiry), now)}.</p>
        {holder?.id === maker.account ? (
          <p>This is your offer.</p>
        ) : taker !== undefined && taker !== holder?.id ? (
          <p>Reserved for account {taker.toString()}.</p>
        ) : (
          <button type="button" disabled={busy || !holder?.key} onClick={() => void accept()}>
            Accept
          </button>
        )}
      </div>
    </article>
  );
}

/** A value for <input type="datetime-local">, which is in local time. */
function toLocalInput(ms: number): string {
  const offset = new Date(ms).getTimezoneOffset() * 60_000;
  return new Date(ms - offset).toISOString().slice(0, 16);
}

function NewOffer({ holder }: { holder: Holder }) {
  const { market, busy, run } = useApp();
  const { config, price } = market;
  const [side, setSide] = useState<Side>(Side.Buyer);
  const [notional, setNotional] = useState("100");
  const [agreed, setAgreed] = useState(() => (price ? rate(price.rate) : ""));
  const [fixing, setFixing] = useState(() => toLocalInput(Date.now() + 5 * 60_000));
  const [minutes, setMinutes] = useState("30");
  const [taker, setTaker] = useState("");

  const terms = (): Terms => {
    const ms = new Date(fixing).getTime();
    if (!(ms > Date.now())) throw new Error("The fixing time has to be in the future");
    const fixing_time = BigInt(Math.floor(ms / 1000));
    return {
      maker_side: side,
      notional: parseUnits(notional),
      rate: parseUnits(agreed),
      offer_expiry: fixing_time,
      fixing_time,
      deliver_by: fixing_time + config.fix_window + BigInt(minutes) * 60n,
      taker: taker === "" ? undefined : BigInt(taker),
    };
  };

  let cost: bigint | undefined;
  try {
    cost = (parseUnits(notional) * parseUnits(agreed)) / ONE;
  } catch {
    cost = undefined; // Still typing.
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run("Publishing the offer", async () =>
      client.open(signerFor(holder.session), holder.key!, holder.id, terms()),
    );
  };

  return (
    <form onSubmit={submit}>
      <div className="pair">
        <Field label="I want to">
          <select value={side} onChange={(e) => setSide(Number(e.target.value) as Side)}>
            <option value={Side.Buyer}>Buy euros</option>
            <option value={Side.Seller}>Sell euros</option>
          </select>
        </Field>
        <Field label="Amount, EURC">
          <input
            inputMode="decimal"
            required
            value={notional}
            onChange={(e) => setNotional(e.target.value)}
          />
        </Field>
      </div>
      <div className="pair">
        <Field
          label="Rate, USDC per EURC"
          hint={price ? `Market ${rate(price.rate)}` : "No market price right now"}
        >
          <input
            inputMode="decimal"
            required
            value={agreed}
            onChange={(e) => setAgreed(e.target.value)}
          />
        </Field>
        <Field label="Fixing time">
          <input
            type="datetime-local"
            required
            value={fixing}
            onChange={(e) => setFixing(e.target.value)}
          />
        </Field>
      </div>
      <div className="pair">
        <Field
          label="Minutes to deliver"
          hint={`After the fixing window of ${config.fix_window / 60n} min`}
        >
          <input
            type="number"
            min={1}
            required
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
          />
        </Field>
        <Field label="Only for account number" hint="Empty: anybody can accept">
          <input type="number" min={1} value={taker} onChange={(e) => setTaker(e.target.value)} />
        </Field>
      </div>
      {cost !== undefined && (
        <p className="hint">
          You will {side === Side.Buyer ? "pay" : "receive"} {usd(cost)}. Publishing locks{" "}
          {usd((cost * BigInt(config.initial_margin_bps)) / 10_000n)} as margin.
        </p>
      )}
      <button type="submit" disabled={busy || !holder.key}>
        Publish offer
      </button>
    </form>
  );
}
