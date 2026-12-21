import { Status } from "@fixwell/client";
import type { ReactNode } from "react";
import { Calculator } from "./Calculator.tsx";
import { CoinScene } from "./Coins.tsx";
import { Quotes } from "./PriceGuard.tsx";
import type { Market } from "./state.ts";
import { ageAt, eur, rate, usd } from "./ui.tsx";
import { Lifecycle, QuoteSpread } from "./visuals.tsx";

interface Props {
  market: Market | undefined;
  signedIn: boolean;
  busy: boolean;
  onDemo: () => void;
}

/** Green arrow square with a dark label, as a link or a button. */
export function Go({
  href,
  onClick,
  disabled,
  children,
}: {
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
  children: ReactNode;
}) {
  const inner = (
    <>
      <i aria-hidden="true">→</i>
      <span>{children}</span>
    </>
  );
  return href ? (
    <a className="go" href={href}>
      {inner}
    </a>
  ) : (
    <button type="button" className="go" onClick={onClick} disabled={disabled}>
      {inner}
    </button>
  );
}

export function Star({ className = "" }: { className?: string }) {
  return (
    <svg className={`star ${className}`} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" />
    </svg>
  );
}

const FAQ: [string, string][] = [
  [
    "Is this real money?",
    "No. Everything runs on Stellar testnet with test USDC and test EURC. The code is unaudited.",
  ],
  [
    "What if the other side does not deliver?",
    "After the delivery window you get your own deposit back, plus your loss and a 1% penalty from their margin, as far as it reaches.",
  ],
  [
    "What if the market moves a lot before the fixing?",
    "Each side posts 5% margin. If the rate moves against one side, they are asked to top up; the margin bar on the trade page shows how close it is.",
  ],
  [
    "Where does the price come from?",
    "At the fixing time the contract takes the median of independent feeds and drops any feed too far from the others. Nobody can choose a better moment.",
  ],
  [
    "Why a post-quantum key?",
    "Delivery is signed with an ML-DSA key checked on chain, so a stolen wallet key alone cannot settle a trade. The refusal room shows the attempt failing.",
  ],
];

export function Landing({ market, signedIn, busy, onDemo }: Props) {
  const settled = market?.forwards.filter(({ forward: f }) => f.status === Status.Settled).length;
  return (
    <>
      <section className="hero">
        <div>
          <p className="eyebrow">Lock a USDC/EURC rate today with</p>
          <h1>
            Fixwell
            <br />
            forwards
          </h1>
          <p className="sub">
            Know today what your euros will cost next month. On the agreed date both currencies
            change hands in one transaction, or neither does.
          </p>
          <div className="actions">
            {signedIn ? (
              <Go href="#/">Open your dashboard</Go>
            ) : (
              <Go onClick={onDemo} disabled={busy}>
                Try it with two demo companies
              </Go>
            )}
            <a
              className="button plain"
              href="#preview"
              onClick={(e) => {
                e.preventDefault();
                document.getElementById("preview")?.scrollIntoView();
              }}
            >
              See a real trade
            </a>
          </div>
          {!signedIn && (
            <p className="small">
              Takes about a minute. You play both the importer and the exporter, with test money.
            </p>
          )}
        </div>
        <div className="hero-art">
          <CoinScene />
          <LiveRate market={market} />
        </div>
      </section>

      <section className="swap">
        <CoinScene className="small-coins" />
        <div>
          <p className="eyebrow">At delivery</p>
          <h2>USDC and EURC change hands in one transaction, or neither does</h2>
        </div>
      </section>

      <Calculator market={market} />

      <section className="steps">
        <p className="eyebrow">How it works</p>
        <h2>Three steps, from handshake to settlement</h2>
        <ol>
          <li>
            <span className="count">
              .01<sup>step</sup>
            </span>
            <h3>Agree</h3>
            <p>One side offers a rate, the other accepts it. Each posts 5% margin in USDC.</p>
          </li>
          <li>
            <span className="count">
              .02<sup>step</sup>
            </span>
            <h3>Fix</h3>
            <p>
              At the agreed millisecond the contract takes the median of independent price feeds.
            </p>
          </li>
          <li>
            <span className="count">
              .03<sup>step</sup>
            </span>
            <h3>Deliver</h3>
            <p>
              Both sides sign with a post-quantum key. The second delivery swaps USDC and EURC and
              returns both margins.
            </p>
          </li>
        </ol>
      </section>

      <section className="big-number">
        <strong>{settled ?? "…"}</strong>
        <p>forwards settled on Stellar testnet so far, each one with a record you can check.</p>
        <Go href="#/proof">See the proof</Go>
        <p className="small">
          Test money, unaudited code. Nothing here is an offer of a financial product.
        </p>
      </section>

      <Preview market={market} />

      <section className="faq">
        <p className="eyebrow">Questions</p>
        <h2>Before you try it</h2>
        {FAQ.map(([q, a]) => (
          <details key={q}>
            <summary>{q}</summary>
            <p>{a}</p>
          </details>
        ))}
      </section>

      <div className="marquee" aria-hidden="true">
        <div>
          {[0, 1].map((i) => (
            <span key={i}>
              FIXWELL <Star /> RATE LOCKED <Star /> FIXWELL <Star /> RATE LOCKED <Star />
            </span>
          ))}
        </div>
      </div>
    </>
  );
}

function LiveRate({ market }: { market: Market | undefined }) {
  const price = market?.price;
  // Priced at the rate as shown, so the two numbers agree.
  const cost = price && 100_000n * ((price.rate / 100n) * 100n);
  return (
    <aside className="box live-rate">
      <Star className="corner" />
      <span className="label">1 EURC costs now</span>
      <strong>{price ? rate(price.rate) : market ? "No price" : "…"}</strong>
      <span>USDC, median of {price ? price.quotes.length : 3} feeds on Stellar</span>
      {cost !== undefined && (
        <p>
          <strong>100,000.00 EURC</strong> is <strong>{usd(cost)}</strong>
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
      <p className="eyebrow">Proof</p>
      <h2>A trade that settled on testnet</h2>
      {!market ? (
        <p className="empty">Reading the contract…</p>
      ) : !example || !fixing ? (
        <p className="empty">No trade has settled yet.</p>
      ) : (
        <div className="box">
          <header>
            <h3>
              {eur(example.forward.terms.notional)} for {usd(example.forward.usdc_amount)}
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
              age={(q) => ageAt(q.timestamp, fixing.price.as_of)}
              sources={market.config.guard.sources}
            />
          </div>
        </div>
      )}
    </section>
  );
}
