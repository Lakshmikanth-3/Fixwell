/** Contract types as the SDK decodes them. Amounts and rates have 7 decimals. */

export const ONE = 10_000_000n;

export const Side = { Buyer: 0, Seller: 1 } as const;
export type Side = (typeof Side)[keyof typeof Side];

export const Status = {
  Offered: 0,
  Cancelled: 1,
  Active: 2,
  Fixed: 3,
  Settled: 4,
  ClosedOut: 5,
  Liquidated: 6,
} as const;
export type Status = (typeof Status)[keyof typeof Status];

export const QuoteStatus = { Used: 0, Missing: 1, Stale: 2, Deviating: 3 } as const;
export type QuoteStatus = (typeof QuoteStatus)[keyof typeof QuoteStatus];

export interface Terms {
  maker_side: Side;
  notional: bigint;
  rate: bigint;
  offer_expiry: bigint;
  fixing_time: bigint;
  deliver_by: bigint;
  taker: bigint | undefined;
}

export interface Leg {
  /** 0 until somebody accepts the offer. */
  account: bigint;
  margin: bigint;
  delivered: boolean;
}

export interface MarginCall {
  side: Side;
  amount: bigint;
  deadline: bigint;
}

export interface Quote {
  name: string;
  provider: string;
  rate: bigint;
  timestamp: bigint;
  status: QuoteStatus;
}

export interface Price {
  as_of: bigint;
  rate: bigint;
  quotes: Quote[];
}

export interface Fixing {
  price: Price;
  ledger: number;
  recorded_at: bigint;
}

export interface Forward {
  terms: Terms;
  status: Status;
  usdc_amount: bigint;
  buyer: Leg;
  seller: Leg;
  /** At most one. */
  margin_call: MarginCall[];
  /** At most one. */
  fixing: Fixing[];
}

export interface Balance {
  usdc: bigint;
  eurc: bigint;
}

export interface Account {
  owner: string;
  pq_key_hash: Uint8Array;
  nonce: bigint;
}

/** An ML-DSA-44 signature with the public key it belongs to. */
export interface PqProof {
  key: Uint8Array;
  sig: Uint8Array;
}

export type FeedAsset = { tag: "Other"; values: [string] } | { tag: "Stellar"; values: [string] };

export interface Source {
  name: string;
  provider: string;
  feed:
    | { tag: "Sep40"; values: [{ contract: string; pair: FeedAsset[] }] }
    | { tag: "Chainlink"; values: [{ proxy: string; pair: Uint8Array[] }] };
  max_age: bigint;
}

export interface Config {
  usdc: string;
  eurc: string;
  usdc_name: string;
  eurc_name: string;
  cctp_transmitter: string;
  attributor: string;
  guard: {
    sources: Source[];
    min_feeds: number;
    min_providers: number;
    max_deviation_bps: number;
  };
  initial_margin_bps: number;
  maintenance_margin_bps: number;
  default_penalty_bps: number;
  cure_period: bigint;
  fix_delay: bigint;
  fix_window: bigint;
}

/** Gain or loss in USDC for `side` if EURC trades at `spot`. Same math as the contract. */
export function pnl(side: Side, notional: bigint, rate: bigint, spot: bigint): bigint {
  const buyer = (notional * (spot - rate)) / ONE;
  return side === Side.Buyer ? buyer : -buyer;
}

export function isFinished(forward: Forward): boolean {
  const open: Status[] = [Status.Offered, Status.Active, Status.Fixed];
  return !open.includes(forward.status);
}

export function sideOf(forward: Forward, account: bigint): Side | undefined {
  if (forward.buyer.account === account) return Side.Buyer;
  if (forward.seller.account === account) return Side.Seller;
  return undefined;
}

/** "1234.5" -> 12345000000n. Rejects more than 7 decimals instead of rounding. */
export function parseUnits(text: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(text.trim());
  if (!match) throw new Error(`Not an amount with up to 7 decimals: "${text}"`);
  return BigInt(match[1]!) * ONE + BigInt((match[2] ?? "").padEnd(7, "0"));
}

export function formatUnits(value: bigint, minDecimals = 2): string {
  const sign = value < 0n ? "-" : "";
  const abs = value < 0n ? -value : value;
  const fraction = (abs % ONE).toString().padStart(7, "0").replace(/0+$/, "");
  const whole = (abs / ONE).toString().replace(/\B(?=(\d{3})+$)/g, ",");
  const decimals = fraction.padEnd(minDecimals, "0");
  return `${sign}${whole}${decimals ? `.${decimals}` : ""}`;
}
