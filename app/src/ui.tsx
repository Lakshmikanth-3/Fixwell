import { type ReactNode, useState } from "react";

import { formatUnits, Side, Status } from "@fixwell/client";
import { net } from "./session.ts";

/** Cuts an amount to whole cents. */
const cents = (v: bigint) => (v / 100_000n) * 100_000n;
export const amount = (v: bigint) => formatUnits(cents(v));
export const usd = (v: bigint) => `${amount(v)} USDC`;
export const eur = (v: bigint) => `${amount(v)} EURC`;
/** Rates to a tenth of a pip. */
export const rate = (v: bigint) => formatUnits((v / 100n) * 100n, 4);

export const STATUS: Record<Status, { text: string; tone: string }> = {
  [Status.Offered]: { text: "Offered", tone: "quiet" },
  [Status.Cancelled]: { text: "Cancelled", tone: "quiet" },
  [Status.Active]: { text: "Locked", tone: "info" },
  [Status.Fixed]: { text: "Awaiting delivery", tone: "warn" },
  [Status.Settled]: { text: "Settled", tone: "good" },
  [Status.ClosedOut]: { text: "Closed out", tone: "bad" },
  [Status.Liquidated]: { text: "Liquidated", tone: "bad" },
};

export const sideVerb = (side: Side) => (side === Side.Buyer ? "Buy" : "Sell");

export function Badge({ tone, children }: { tone: string; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

/** A gain or loss in USDC. */
export function Signed({ value }: { value: bigint }) {
  const shown = cents(value);
  const tone = shown > 0n ? "gain" : shown < 0n ? "loss" : undefined;
  return (
    <span className={tone}>
      {shown > 0n ? "+" : ""}
      {amount(value)}
    </span>
  );
}

const local = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

export function Time({ seconds }: { seconds: bigint }) {
  const date = new Date(Number(seconds) * 1000);
  return (
    <time dateTime={date.toISOString()} title={date.toISOString()}>
      {local.format(date)}
    </time>
  );
}

/** "in 3 min", "12 s ago" */
export function relative(seconds: number, now: number): string {
  const diff = seconds - now;
  const abs = Math.abs(diff);
  const [n, unit] =
    abs < 120
      ? [abs, "s"]
      : abs < 7200
        ? [Math.round(abs / 60), "min"]
        : abs < 172_800
          ? [Math.round(abs / 3600), "h"]
          : [Math.round(abs / 86_400), "days"];
  return diff >= 0 ? `in ${n} ${unit}` : `${n} ${unit} ago`;
}

/** How long before a fixing time a price was published. */
export function ageAt(published: bigint, fixingTime: bigint): string {
  if (published === fixingTime) return "at fixing time";
  return relative(Number(published), Number(fixingTime)).replace("ago", "before");
}

const short = (text: string) => `${text.slice(0, 6)}…${text.slice(-6)}`;

export function TxLink({ hash, children }: { hash: string; children?: ReactNode }) {
  return (
    <a href={`${net.explorerUrl}/tx/${hash}`} target="_blank" rel="noreferrer" title={hash}>
      {children ?? <code>{short(hash)}</code>}
    </a>
  );
}

export function Copy({ text, full = false }: { text: string; full?: boolean }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <button type="button" className="copy" onClick={() => void copy()} title={`Copy ${text}`}>
      <code>{full ? text : short(text)}</code>
      <span>{copied ? "Copied" : "Copy"}</span>
    </button>
  );
}

/** A figure with its label above and a note below. */
export function Stat(props: { label: string; note?: ReactNode; children: ReactNode }) {
  return (
    <div className="stat">
      <span className="label">{props.label}</span>
      <strong>{props.children}</strong>
      {props.note !== undefined && <small>{props.note}</small>}
    </div>
  );
}

/** Picks one of a few values. */
export function Segmented<T extends string | number>(props: {
  label: string;
  value: T;
  options: { value: T; text: string }[];
  disabled?: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <div className="segmented" role="group" aria-label={props.label}>
      {props.options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === props.value}
          disabled={props.disabled}
          onClick={() => props.onChange(o.value)}
        >
          {o.text}
        </button>
      ))}
    </div>
  );
}

export function PageTitle(props: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="page-title">
      <div>
        <h1>{props.title}</h1>
        {props.children && <p>{props.children}</p>}
      </div>
      {props.action}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="nothing">
      <strong>{title}</strong>
      <p>{children}</p>
    </div>
  );
}

export function Field(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{props.label}</span>
      {props.children}
      {props.hint && <small>{props.hint}</small>}
    </label>
  );
}
