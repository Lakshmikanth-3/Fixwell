import { Status } from "@fixwell/client";
import { Quotes } from "./PriceGuard.tsx";
import type { Market } from "./state.ts";
import { eur, rate, relative, usd } from "./ui.tsx";
import { Lifecycle, QuoteSpread } from "./visuals.tsx";

interface Props {
  market: Market | undefined;
  signedIn: boolean;
  busy: boolean;
  onDemo: () => void;
}

export function Landing({ market, signedIn, busy, onDemo }: Props) {
  return (
    <>
      <section className="hero">
        <div>
          <h1>Know today what your euros will cost next month</h1>
          <p>
            Lock a USDC/EURC rate with a counterparty. On the agreed date both currencies change
            hands in one transaction, or neither does.
          </p>
          <div className="actions">
            {signedIn ? (
              <a className="button" href="#/">
                Open your treasury
              </a>
            ) : (
              <button type="button" onClick={onDemo} disabled={busy}>
                Try it with two demo companies
              </button>
            )}
            <a href="#preview">See a real trade</a>
          </div>
          {!signedIn && (
            <p className="small">
              Takes about a minute. You play both the importer and the exporter, with test money.
            </p>
          )}
        </div>
        <LiveRate market={market} />
      </section>

      <Preview market={market} />

      <section className="explain">
        <h2>What happens to your money</h2>
        <ol>
          <li>
            <h3>Agree</h3>
            <p>One side offers a rate, the other accepts it. Each posts 5% margin in USDC.</p>
          </li>
          <li>
            <h3>Fix</h3>
            <p>
              At the agreed time the contract takes the median of independent price feeds. Nobody
              can pick a better moment.
            </p>
          </li>
          <li>
            <h3>Deliver</h3>
            <p>
              Both sides sign with a post-quantum key. The second delivery swaps USDC and EURC and
              returns both margins.
            </p>
          </li>
        </ol>
        <p>
          If the other side does not deliver, you get your money back, plus your loss and a 1%
          penalty from their margin, as far as it reaches.
        </p>
      </section>
    </>
  );
}

function LiveRate({ market }: { market: Market | undefined }) {
  const price = market?.price;
  const cost = price && 100_000n * price.rate;
  return (
    <aside className="live-rate">
      <span>1 EURC costs now</span>
      <strong>{price ? rate(price.rate) : market ? "No price" : "…"}</strong>
      <span>USDC, median of {price ? price.quotes.length : 3} feeds on Stellar</span>
      {cost !== undefined && (
        <p>
          <span className="eur">100,000.00 EURC</span> is <span className="usd">{usd(cost)}</span>
        </p>
      )}
    </aside>
  );
}

/** The newest settled forward, shown with the same parts as the real pages. */
function Preview({ market }: { market: Market | undefined }) {
  const example = market?.forwards.findLast(({ forward: f }) => f.status === Status.Settled);
  const fixing = example?.forward.fixing[0];
  return (
    <section id="preview" className="preview">
      <h2>A trade that settled on testnet</h2>
      {!market ? (
        <p className="empty">Reading the contract…</p>
      ) : !example || !fixing ? (
        <p className="empty">No trade has settled yet.</p>
      ) : (
        <div className="panel">
          <header>
            <h3>
              <span className="eur">{eur(example.forward.terms.notional)}</span> for{" "}
              <span className="usd">{usd(example.forward.usdc_amount)}</span>
            </h3>
            <a href={`#/proof/${example.id}`}>Check the proof</a>
          </header>
          <Lifecycle forward={example.forward} />
          <div className="columns">
            <div>
              <h4>How far the feeds were apart</h4>
              <QuoteSpread price={fixing.price} bandBps={market.config.guard.max_deviation_bps} />
              <p className="hint">Feeds outside the band are dropped before the median is taken.</p>
            </div>
            <Quotes
              price={fixing.price}
              age={(q) =>
                relative(Number(q.timestamp), Number(fixing.price.as_of)).replace("ago", "before")
              }
            />
          </div>
        </div>
      )}
    </section>
  );
}
