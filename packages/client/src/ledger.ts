import { sha256 } from "@noble/hashes/sha2.js";
import { xdr } from "@stellar/stellar-sdk";

import type { Deployment } from "./network.ts";

export interface LedgerClose {
  sequence: number;
  hash: string;
  /** Close time in milliseconds since 1970 (CAP-88). */
  closeTimeMs: bigint;
}

const hex = (bytes: Uint8Array) =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/**
 * Reads a ledger's millisecond close time from its header.
 *
 * Contracts only see whole seconds, so this is checked off chain: the header is
 * hashed and must match the ledger hash, which the network signed.
 */
export function decodeLedgerClose(headerXdr: string, expectedHash: string): LedgerClose {
  const bytes = fromBase64(headerXdr);
  const hash = hex(sha256(bytes));
  if (hash !== expectedHash) throw new Error("Ledger header does not match the ledger hash");
  const header = xdr.LedgerHeader.fromXDR(bytes);
  const ext = header.scpValue.ext;
  switch (ext.type) {
    case "stellarValueSignedMs":
    case "stellarValueEmptyTxSetMs":
      return { sequence: header.ledgerSeq, hash, closeTimeMs: ext.value.closeTimeMs };
    default:
      throw new Error("This ledger predates millisecond close times");
  }
}

export async function ledgerClose(net: Deployment, sequence: number): Promise<LedgerClose> {
  const res = await fetch(`${net.horizonUrl}/ledgers/${sequence}`);
  if (!res.ok) throw new Error(`Ledger ${sequence}: HTTP ${res.status}`);
  const { hash, header_xdr } = (await res.json()) as { hash: string; header_xdr: string };
  return decodeLedgerClose(header_xdr, hash);
}
