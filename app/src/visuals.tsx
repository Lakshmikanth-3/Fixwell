import { type Forward, type Price, QuoteStatus, Status } from "@fixwell/client";
import { useNow } from "./state.ts";
import { rate, Time, usd } from "./ui.tsx";

/** What a side's margin is worth now, against the two levels that matter. */
export function MarginHealth(props: { equity: bigint; maintenance: bigint; initial: bigint }) {
  const { equity, maintenance, initial } = props;
  const percent = (v: bigint) => {
    const p = Number((v * 1000n) / (initial * 2n)) / 10;
    return `${Math.max(0, Math.min(100, p))}%`;
  };
  const tone = equity < maintenance ? "bad" : "good";
  return (
    <div className="health">
      <div>
        <span className="label">Margin health</span>
        <span>
          {usd(equity)} after losses. Margin call below {usd(maintenance)}
        </span>
      </div>
      <div
        className="bar"
        role="meter"
        aria-label="Margin after losses"
        aria-valuemin={0}
        aria-valuemax={Number(initial * 2n)}
        aria-valuenow={Number(equity)}
        aria-valuetext={usd(equity)}
      >
        <i className={tone} style={{ width: percent(equity) }} />
        <b style={{ left: percent(maintenance) }} title="Margin call level" />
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
        {answered.map((q, i) => (
          <i
            key={q.name}
            className={q.status === QuoteStatus.Used ? undefined : "dropped"}
            style={{
              left: `${x(percent(q.rate))}%`,
              // One row each, so that equal quotes do not hide one another.
              top: `${((i + 1) * 100) / (answered.length + 1)}%`,
            }}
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
