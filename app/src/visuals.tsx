import { type Forward, type Price, QuoteStatus, Side, Status } from "@fixwell/client";
import { useNow } from "./state.ts";
import { eur, rate, Time, usd } from "./ui.tsx";

/** What each side hands over, from the point of view of `side`. */
export function Exchange({ forward, side }: { forward: Forward; side: Side }) {
  const dollars = <strong className="usd">{usd(forward.usdc_amount)}</strong>;
  const euros = <strong className="eur">{eur(forward.terms.notional)}</strong>;
  const buys = side === Side.Buyer;
  return (
    <div className="exchange">
      <div>
        <span>You deliver</span>
        {buys ? dollars : euros}
      </div>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M4 8h15m-4-4 4 4-4 4M20 16H5m4-4-4 4 4 4" />
      </svg>
      <div>
        <span>You receive</span>
        {buys ? euros : dollars}
      </div>
    </div>
  );
}

const ENDINGS: Partial<Record<Status, { name: string; note: string }>> = {
  [Status.Cancelled]: { name: "Cancelled", note: "By the maker" },
  [Status.ClosedOut]: { name: "Closed out", note: "Delivery was missed" },
  [Status.Liquidated]: { name: "Liquidated", note: "Margin ran short" },
};

/** The forward's life as a line: what is done, what is next. */
export function Lifecycle({ forward }: { forward: Forward }) {
  const now = useNow();
  const { status, terms, fixing } = forward;
  const ended = ENDINGS[status];
  const accepted = forward.buyer.account !== 0n && forward.seller.account !== 0n;
  const fixed = fixing[0];
  const steps = [
    { name: "Offered", done: true, note: rate(terms.rate) },
    {
      name: "Rate locked",
      done: accepted,
      note: accepted ? "Both posted margin" : "Needs a taker",
    },
    {
      name: "Fixing",
      done: fixed !== undefined,
      note: fixed ? rate(fixed.price.rate) : <Time seconds={terms.fixing_time} />,
    },
    {
      name: ended?.name ?? (status === Status.Settled ? "Settled" : "Delivery"),
      done: status === Status.Settled || ended !== undefined,
      note:
        status === Status.Settled ? (
          "Both delivered"
        ) : ended ? (
          ended.note
        ) : (
          <>
            {now > Number(terms.deliver_by) ? "Was due" : "By"} <Time seconds={terms.deliver_by} />
          </>
        ),
    },
  ];
  const next = steps.findIndex((s) => !s.done);
  return (
    <ol className={ended ? "lifecycle ended" : "lifecycle"}>
      {steps.map((s, i) => (
        <li key={s.name} className={s.done ? "done" : i === next && !ended ? "next-up" : undefined}>
          <strong>{s.name}</strong>
          <span>{s.note}</span>
        </li>
      ))}
    </ol>
  );
}

/** Every quote's distance from the median, against the band the guard accepts. */
export function QuoteSpread({ price, bandBps }: { price: Price; bandBps: number }) {
  const band = bandBps / 100;
  const answered = price.quotes.filter((q) => q.status !== QuoteStatus.Missing);
  const percent = (value: bigint) =>
    Number(((value - price.rate) * 1_000_000n) / price.rate) / 10_000;
  // The axis shows half a band more on each side; anything further sits at the edge.
  const x = (p: number) => 50 + Math.max(-49, Math.min(49, (p / (band * 1.5)) * 50));
  return (
    <figure className="spread">
      <div className="axis">
        <div className="band" style={{ left: `${x(-band)}%`, right: `${100 - x(band)}%` }} />
        <div className="median" />
        {answered.map((q) => (
          <i
            key={q.name}
            className={q.status === QuoteStatus.Used ? undefined : "dropped"}
            style={{ left: `${x(percent(q.rate))}%` }}
            title={`${q.name}: ${rate(q.rate)}, ${percent(q.rate).toFixed(3)}% from the median`}
          />
        ))}
      </div>
      <figcaption>
        <span style={{ left: `${x(-band)}%` }}>−{band}%</span>
        <span style={{ left: "50%" }}>median {rate(price.rate)}</span>
        <span style={{ left: `${x(band)}%` }}>+{band}%</span>
      </figcaption>
    </figure>
  );
}
