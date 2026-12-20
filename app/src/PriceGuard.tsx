import { type Price, type Quote, QuoteStatus, type Source } from "@fixwell/client";
import { useApp, useNow } from "./state.ts";
import { Badge, rate, relative } from "./ui.tsx";
import { QuoteSpread } from "./visuals.tsx";

const VERDICT: Record<QuoteStatus, { text: string; tone: string }> = {
  [QuoteStatus.Used]: { text: "Used", tone: "good" },
  [QuoteStatus.Missing]: { text: "No answer", tone: "bad" },
  [QuoteStatus.Stale]: { text: "Too old", tone: "warn" },
  [QuoteStatus.Deviating]: { text: "Too far off", tone: "warn" },
};

const NAMES: Record<string, string> = {
  reflector_fx: "Reflector EUR/USD (FX market)",
  reflector_cex: "Reflector EURC/USDC",
  chainlink: "Chainlink EURC/USDC",
};

/** How old a source's price may be, as "15 min" or "26 h". */
const limit = (seconds: bigint) =>
  seconds < 7200n ? `${seconds / 60n} min` : `${seconds / 3600n} h`;

export function Quotes({
  price,
  age,
  sources,
}: {
  price: Price;
  age: (quote: Quote) => string;
  sources: Source[];
}) {
  const maxAge = new Map(sources.map((s) => [s.name, s.max_age]));
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Source</th>
            <th>Rate</th>
            <th>Published</th>
            <th className="wide-only">Verdict</th>
          </tr>
        </thead>
        <tbody>
          {price.quotes.map((q) => {
            const answered = q.status !== QuoteStatus.Missing;
            return (
              <tr key={q.name}>
                <td>
                  {NAMES[q.name] ?? q.name}
                  <span className="phone-only">
                    <Badge tone={VERDICT[q.status].tone}>{VERDICT[q.status].text}</Badge>
                  </span>
                </td>
                <td>{answered && rate(q.rate)}</td>
                <td>
                  {answered && age(q)}
                  {maxAge.has(q.name) && (
                    <span className="limit">accepted up to {limit(maxAge.get(q.name)!)}</span>
                  )}
                </td>
                <td className="wide-only">
                  <Badge tone={VERDICT[q.status].tone}>{VERDICT[q.status].text}</Badge>
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th>Median</th>
            <th>{rate(price.rate)}</th>
            <td></td>
            <td className="wide-only"></td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

export function PriceGuard() {
  const { market } = useApp();
  const now = useNow();
  const { guard } = market.config;
  return (
    <section className="box">
      <h2>Price guard</h2>
      {market.price ? (
        <>
          <QuoteSpread price={market.price} bandBps={guard.max_deviation_bps} />
          <Quotes
            price={market.price}
            age={(q) => relative(Number(q.timestamp), now)}
            sources={guard.sources}
          />
        </>
      ) : (
        <p className="warning">No price right now. {market.priceError}</p>
      )}
      <p className="hint">
        A price needs {guard.min_feeds} sources from {guard.min_providers} operators within{" "}
        {guard.max_deviation_bps / 100}% of the median. Without one, nothing can be fixed or
        liquidated. Chainlink's testnet feed publishes about once a day, so its prices count for up
        to 26 hours; Reflector publishes every few minutes, so its count for 15. Both Reflector
        feeds come from one operator and count as one.
      </p>
    </section>
  );
}
