/** A spreadsheet of the reader's forwards, built in the browser. */
import { type Forward, formatUnits, pnl, Side } from "@fixwell/client";
import { STATUS } from "./ui.tsx";

type Row = { id: bigint; forward: Forward; side: Side };

const cell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
const signed = (v: bigint) => (v < 0n ? `-${formatUnits(-v)}` : formatUnits(v));
const time = (seconds: bigint) => new Date(Number(seconds) * 1000).toISOString();

export function forwardsCsv(rows: Row[], proofUrl: (id: bigint) => string): string {
  const head = [
    "Forward",
    "My side",
    "Status",
    "EURC",
    "USDC",
    "Agreed rate",
    "Fixing rate",
    "My gain against the fixing (USDC)",
    "Fixing time (UTC)",
    "Deliver by (UTC)",
    "Proof",
  ];
  const lines = rows.map(({ id, forward: f, side }) =>
    [
      String(id),
      side === Side.Buyer ? "Buys EURC" : "Sells EURC",
      STATUS[f.status].text,
      formatUnits(f.terms.notional),
      formatUnits(f.usdc_amount),
      formatUnits(f.terms.rate, 4),
      f.fixing[0] ? formatUnits(f.fixing[0].price.rate, 4) : "",
      f.fixing[0] ? signed(pnl(side, f.terms.notional, f.terms.rate, f.fixing[0].price.rate)) : "",
      time(f.terms.fixing_time),
      time(f.terms.deliver_by),
      proofUrl(id),
    ].map(cell),
  );
  return [head, ...lines].map((l) => l.join(",")).join("\r\n");
}

export function download(name: string, text: string, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([text], { type: `${type};charset=utf-8` }));
  const a = Object.assign(document.createElement("a"), { href: url, download: name });
  a.click();
  URL.revokeObjectURL(url);
}
