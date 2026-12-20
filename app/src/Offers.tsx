import { type FormEvent, useState } from "react";

import { type Forward, ONE, parseUnits, pnl, Side, Status, type Terms } from "@fixwell/client";
import { client, signerFor } from "./session.ts";
import { type Holder, useApp, useNow } from "./state.ts";
import {
  amount,
  Empty,
  eur,
  Field,
  PageTitle,
  rate,
  relative,
  Segmented,
  sideVerb,
  Signed,
  Stat,
  Time,
  usd,
} from "./ui.tsx";

export function Offers() {
  const { market, holder } = useApp();
  const now = useNow();
  const offers = market.forwards.filter(
    ({ forward: f }) => f.status === Status.Offered && Number(f.terms.offer_expiry) > now,
  );
  return (
    <>
      <PageTitle title="Offers">
        Take a rate somebody has offered, or offer your own. Both sides post{" "}
        {market.config.initial_margin_bps / 100}% margin in USDC.
      </PageTitle>
      <div className="columns">
        <section className="box">
          <h2>Open offers</h2>
          {offers.length === 0 ? (
            <Empty title="No offers right now">{holder && "Publish one with the form."}</Empty>
          ) : (
            offers.map(({ id, forward }) => <Offer key={id} id={id} forward={forward} now={now} />)
          )}
        </section>
        <section className="box">
          <h2>Make an offer</h2>
          {holder ? (
            <NewOffer key={holder.id} holder={holder} />
          ) : (
            <p className="empty">
              You need an account for this. <a href="#/about">Try the two demo companies</a> or
              connect a wallet.
            </p>
          )}
        </section>
      </div>
    </>
  );
}

/** The demo has nobody else, so one person has to take both sides. */
const DEMO_HINT: Record<string, string> = {
  Importer: "To accept it, switch to the exporter at the top. ",
  Exporter: "To accept it, switch to the importer at the top. ",
};

function Offer({ id, forward, now }: { id: bigint; forward: Forward; now: number }) {
  const { market, holder, busy, run } = useApp();
  const { terms } = forward;
  const makerBuys = terms.maker_side === Side.Buyer;
  const maker = makerBuys ? forward.buyer : forward.seller;
  const mine = holder?.id === maker.account;
  // Makers read their own offer from their own side, everybody else as the taker.
  const buys = mine === makerBuys;
  const side = buys ? Side.Buyer : Side.Seller;
  const taker = terms.taker ?? undefined;
  const spot = market.price?.rate;

  const accept = async () => {
    if (!holder?.key) return;
    const { session, key, id: account } = holder;
    const ok = await run("Accepting the offer", "Offer accepted, the rate is locked", () =>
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
      <div className="stats">
        <Stat label="You deliver" note={buys ? "USDC" : "EURC"}>
          {amount(buys ? forward.usdc_amount : terms.notional)}
        </Stat>
        <Stat label="You receive" note={buys ? "EURC" : "USDC"}>
          {amount(buys ? terms.notional : forward.usdc_amount)}
        </Stat>
        <Stat label="Your margin" note="USDC">
          {amount(maker.margin)}
        </Stat>
      </div>
      <dl>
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
            <dt>Gain against spot {rate(spot)}, USDC</dt>
            <dd>
              <Signed value={pnl(side, terms.notional, terms.rate, spot)} />
            </dd>
          </>
        )}
      </dl>
      <div className="next">
        <p>Offer ends {relative(Number(terms.offer_expiry), now)}.</p>
        {mine ? (
          <p>
            This is your offer. {DEMO_HINT[holder!.session.label]}You can cancel it in{" "}
            <a href="#/trades">My trades</a>.
          </p>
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

/** A positive decimal, or undefined while it is not one. */
function parsed(text: string): bigint | undefined {
  if (!/^\s*\d+(\.\d+)?\s*$/.test(text)) return undefined;
  try {
    return parseUnits(text.trim());
  } catch {
    return undefined;
  }
}

/** A value for <input type="datetime-local">, which is in local time. */
function toLocalInput(ms: number): string {
  const offset = new Date(ms).getTimezoneOffset() * 60_000;
  return new Date(ms - offset).toISOString().slice(0, 16);
}

function NewOffer({ holder }: { holder: Holder }) {
  const { market, busy, run } = useApp();
  const { config, price } = market;
  const [side, setSide] = useState<Side>(
    holder.session.label === "Exporter" ? Side.Seller : Side.Buyer,
  );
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

  const amount = parsed(notional);
  const price_ = parsed(agreed);
  const problem =
    amount === undefined
      ? "Enter the amount as a number, such as 100 or 2500.50."
      : amount < ONE
        ? "The amount has to be at least 1 EURC."
        : price_ === undefined || price_ <= 0n
          ? "Enter the rate as a number above zero, such as 1.0850."
          : !(new Date(fixing).getTime() > Date.now())
            ? "The fixing time has to be in the future."
            : !/^\d+$/.test(minutes.trim()) || Number(minutes) < 1
              ? "Minutes to deliver has to be a whole number, 1 or more."
              : undefined;
  const cost = problem ? undefined : (amount! * price_!) / ONE;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void run("Publishing the offer", "Offer published", async () =>
      client.open(signerFor(holder.session), holder.key!, holder.id, terms()),
    );
  };

  return (
    <form onSubmit={submit}>
      <Segmented<Side>
        label="I want to"
        value={side}
        options={[
          { value: Side.Buyer, text: "Buy euros" },
          { value: Side.Seller, text: "Sell euros" },
        ]}
        onChange={setSide}
      />
      <div className="pair">
        <Field label="Amount, EURC">
          <input
            inputMode="decimal"
            required
            value={notional}
            onChange={(e) => setNotional(e.target.value)}
          />
        </Field>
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
      </div>
      <div className="pair">
        <Field label="Fixing time">
          <input
            type="datetime-local"
            required
            value={fixing}
            onChange={(e) => setFixing(e.target.value)}
          />
        </Field>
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
      </div>
      <Field label="Only for account number" hint="Empty: anybody can accept">
        <input type="number" min={1} value={taker} onChange={(e) => setTaker(e.target.value)} />
      </Field>
      {cost !== undefined && (
        <p className="hint">
          You will {side === Side.Buyer ? "pay" : "receive"} {usd(cost)}. Publishing locks{" "}
          {usd((cost * BigInt(config.initial_margin_bps)) / 10_000n)} as margin.
        </p>
      )}
      {problem && <p className="warning">{problem}</p>}
      <button type="submit" disabled={busy || !holder.key || problem !== undefined}>
        Publish offer
      </button>
    </form>
  );
}
