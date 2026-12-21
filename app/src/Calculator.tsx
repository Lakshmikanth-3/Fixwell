import { useState } from "react";

import type { Market } from "./state.ts";

const money = (v: number) =>
  v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 0 });

/** What a move in the euro does to an importer's bill, with and without a locked rate. */
export function Calculator({ market }: { market: Market | undefined }) {
  const [euros, setEuros] = useState(100_000);
  const [move, setMove] = useState(3);
  const spot = market?.price ? Number(market.price.rate) / 1e7 : undefined;
  if (spot === undefined) return null;
  const locked = euros * spot;
  const later = euros * spot * (1 + move / 100);
  const diff = later - locked;
  const change =
    diff === 0 ? "Same as today" : `${diff > 0 ? "+" : "-"}$${money(Math.abs(diff))} against today`;
  return (
    <section className="calculator">
      <div>
        <p className="eyebrow">Try your own numbers</p>
        <h2>What a moving euro does to your bill</h2>
        <label>
          <span>You pay a supplier in a month</span>
          <span className="value">€{money(euros)}</span>
          <input
            type="range"
            min={10_000}
            max={1_000_000}
            step={10_000}
            value={euros}
            onChange={(e) => setEuros(Number(e.target.value))}
          />
        </label>
        <label>
          <span>The euro moves by then</span>
          <span className="value">
            {move > 0 ? "+" : ""}
            {move}%
          </span>
          <input
            type="range"
            min={-5}
            max={5}
            step={0.5}
            value={move}
            onChange={(e) => setMove(Number(e.target.value))}
          />
        </label>
      </div>
      <div className="outcomes">
        <div>
          <span className="label">Without a forward</span>
          <strong>${money(later)}</strong>
          <span className={diff > 0 ? "bad" : diff < 0 ? "good" : ""}>{change}</span>
        </div>
        <div className="locked">
          <span className="label">With Fixwell</span>
          <strong>${money(locked)}</strong>
          <span>Known today, whatever the euro does</span>
        </div>
        <p className="small">
          At today&apos;s rate of {spot.toFixed(4)} USDC per EURC, before the 5% margin you post and
          get back. A forward removes the risk both ways: if the euro falls, you do not gain either.
        </p>
      </div>
    </section>
  );
}
