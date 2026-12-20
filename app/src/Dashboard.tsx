import { type Forward, isFinished, pnl, Side, sideOf, Status } from "@fixwell/client";
import { Funds } from "./Funds.tsx";
import { OpenForward } from "./OpenForward.tsx";
import { PriceGuard } from "./PriceGuard.tsx";
import { type Holder, useApp } from "./state.ts";
import { Badge, eur, rate, sideVerb, Signed, STATUS, Time, usd } from "./ui.tsx";

export type Entry = { id: bigint; forward: Forward; side: Side };

export function Dashboard({ holder }: { holder: Holder }) {
  const { market } = useApp();
  const mine = market.forwards
    .map(({ id, forward }) => ({ id, forward, side: sideOf(forward, holder.id) }))
    .filter((e): e is Entry => e.side !== undefined)
    .reverse();
  const open = mine
    .filter((e) => !isFinished(e.forward))
    .sort((a, b) => Number(a.forward.terms.fixing_time - b.forward.terms.fixing_time));
  const finished = mine.filter((e) => isFinished(e.forward));
  const spot = market.price?.rate;

  const nextFixing = open.find((e) => e.forward.status === Status.Active);
  const legs = open.map((e) => (e.side === Side.Buyer ? e.forward.buyer : e.forward.seller));
  const margin = legs.reduce((sum, leg) => sum + leg.margin, 0n);
  const locked = open.filter((e) => e.forward.status !== Status.Offered);
  const total =
    spot === undefined
      ? undefined
      : locked.reduce(
          (sum, { forward: f, side }) => sum + pnl(side, f.terms.notional, f.terms.rate, spot),
          0n,
        );

  return (
    <>
      {!holder.key && (
        <p className="warning">
          This browser does not have the ML-DSA key of account {holder.id.toString()}. You can look,
          but not trade or withdraw.
        </p>
      )}
      <section className="figures">
        <div>
          <span>Free USDC</span>
          <strong className="usd">{usd(holder.balance.usdc)}</strong>
        </div>
        <div>
          <span>Free EURC</span>
          <strong className="eur">{eur(holder.balance.eurc)}</strong>
        </div>
        <div>
          <span>Margin posted</span>
          <strong>{usd(margin)}</strong>
        </div>
        <div>
          <span>Gain against spot</span>
          <strong>{total === undefined ? "No price" : <Signed value={total} />}</strong>
        </div>
        <div>
          <span>Next fixing</span>
          <strong>
            {nextFixing ? <Time seconds={nextFixing.forward.terms.fixing_time} /> : "None"}
          </strong>
        </div>
      </section>

      <section>
        <h2>Open forwards</h2>
        {open.length === 0 ? (
          <p className="box empty">
            Nothing open. <a href="#/offers">Make or accept an offer</a> to lock a rate.
          </p>
        ) : (
          <div className="cards">
            {open.map((e) => (
              <OpenForward key={e.id} {...e} holder={holder} />
            ))}
          </div>
        )}
      </section>

      <div className="columns">
        <Funds holder={holder} />
        <PriceGuard />
      </div>

      {finished.length > 0 && (
        <section className="box">
          <h2>History</h2>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Forward</th>
                  <th>Trade</th>
                  <th>Agreed rate</th>
                  <th>Fixing</th>
                  <th>Result</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {finished.map(({ id, forward: f, side }) => (
                  <tr key={id}>
                    <td>{id.toString()}</td>
                    <td>
                      {sideVerb(side)} {eur(f.terms.notional)}
                    </td>
                    <td>{rate(f.terms.rate)}</td>
                    <td>{f.fixing[0] ? rate(f.fixing[0].price.rate) : "None"}</td>
                    <td>
                      <Badge tone={STATUS[f.status].tone}>{STATUS[f.status].text}</Badge>
                    </td>
                    <td>
                      <a href={`#/proof/${id}`}>Proof</a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
