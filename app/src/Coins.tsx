import { useId } from "react";

type Kind = "usdc" | "eurc";

/**
 * A metallic coin drawn in SVG, tinted to the app's green and black.
 * Generic $ and € marks, not the issuers' logos.
 */
export function Coin({ kind, className = "" }: { kind: Kind; className?: string }) {
  const id = useId().replace(/:/g, "");
  const green = kind === "usdc";
  const face = green ? ["#d9ffd0", "#3dff3d", "#0c6b12"] : ["#f4f4f0", "#8f8f8b", "#1a1a1a"];
  const rim = green ? ["#0a3d0d", "#3dff3d", "#062a08"] : ["#2a2a2a", "#d6d6d0", "#111"];
  return (
    <svg className={`coin ${className}`} viewBox="0 0 200 200" aria-hidden="true">
      <defs>
        <radialGradient id={`f${id}`} cx="35%" cy="30%" r="80%">
          <stop offset="0" stopColor={face[0]} />
          <stop offset="0.45" stopColor={face[1]} />
          <stop offset="1" stopColor={face[2]} />
        </radialGradient>
        <linearGradient id={`r${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={rim[1]} />
          <stop offset="0.5" stopColor={rim[0]} />
          <stop offset="1" stopColor={rim[2]} />
        </linearGradient>
        <linearGradient id={`s${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.55" />
          <stop offset="0.4" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
      </defs>
      {/* edge, offset to look thick */}
      <circle cx="106" cy="108" r="88" fill={rim[2]} />
      <circle cx="100" cy="100" r="90" fill={`url(#r${id})`} />
      <circle cx="100" cy="100" r="74" fill={`url(#f${id})`} />
      <circle
        cx="100"
        cy="100"
        r="66"
        fill="none"
        stroke={green ? "#062a08" : "#0b0b0b"}
        strokeOpacity="0.35"
        strokeWidth="2"
        strokeDasharray="3 5"
      />
      <text
        x="100"
        y="102"
        textAnchor="middle"
        dominantBaseline="central"
        fontFamily="'Instrument Serif', serif"
        fontSize="96"
        fill={green ? "#04310a" : "#0b0b0b"}
        fillOpacity="0.85"
      >
        {green ? "$" : "€"}
      </text>
      <circle cx="100" cy="100" r="90" fill={`url(#s${id})`} />
    </svg>
  );
}

/** Hero scene: two big coins and a small one, floating. */
export function CoinScene() {
  return (
    <div className="coin-scene" aria-hidden="true">
      <div className="glow" />
      <Coin kind="usdc" className="c1" />
      <Coin kind="eurc" className="c2" />
      <Coin kind="usdc" className="c3" />
    </div>
  );
}
