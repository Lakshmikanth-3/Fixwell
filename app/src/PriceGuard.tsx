import { type Price, type Quote, QuoteStatus } from "@fixwell/client";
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
  reflector_fx: "Reflector EUR/USD",
  reflector_cex: "Reflector EURC/USDC",
  chainlink: "Chainlink EURC/USDC",
};

export function Quotes({ price, age }: { price: Price; age: (quote: Quote) => string }) {
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Source</th>
            <th>Rate</th>
            <th>Published</th>
            <th>Verdict</th>
          </tr>
        </thead>
        <tbody>
          {price.quotes.map((q) => {
            const answered = q.status !== QuoteStatus.Missing;
            return (
              <tr key={q.name}>
                <td>{NAMES[q.name] ?? q.name}</td>
                <td>{answered && rate(q.rate)}</td>
                <td>{answered && age(q)}</td>
                <td>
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
            <td></td>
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
          <Quotes price={market.price} age={(q) => relative(Number(q.timestamp), now)} />
        </>
      ) : (
        <p className="warning">No price right now. {market.priceError}</p>
      )}
      <p className="hint">
        A price needs {guard.min_feeds} sources from {guard.min_providers} operators within{" "}
        {guard.max_deviation_bps / 100}% of the median. Without one, nothing can be fixed or
        liquidated.
      </p>
    </section>
  );
}
