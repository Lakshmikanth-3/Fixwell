import { sha256 } from "@noble/hashes/sha2.js";
import { scValToNative, xdr } from "@stellar/stellar-sdk";

import type { FixwellClient } from "./contract.ts";
import { toHex } from "./hex.ts";

export interface IncomingTransfer {
  account: bigint;
  token: string;
  amount: bigint;
  /** Unique id of the transfer event; the contract credits each one once. */
  transfer: Uint8Array;
}

/**
 * Plain token transfers to this contract's muxed deposit addresses that nobody
 * has credited yet, from the RPC's event history (about a week).
 *
 * Transfers the contract makes itself, through `deposit` or CCTP, carry the
 * same kind of event but are credited on the spot. They are told apart by the
 * contract's own event in the same transaction.
 */
export async function incomingTransfers(client: FixwellClient): Promise<IncomingTransfer[]> {
  const { server, net } = client;
  const health = await server.getHealth();
  const startLedger = Math.max(health.oldestLedger, net.deployedAtLedger);
  const filters = [
    { type: "contract" as const, contractIds: [net.usdc.contract, net.eurc.contract] },
    { type: "contract" as const, contractIds: [net.contract] },
  ];
  // Circle's USDC is busy on testnet, so narrow its filter to transfers to us.
  const symbol = (s: string) => xdr.ScVal.scvSymbol(s).toXDR("base64");
  const to = client.contractScVal().toXDR("base64");
  const transfers = { ...filters[0]!, topics: [[symbol("transfer"), "*", to, "*"]] };

  const seen: { tx: string; token: string; topics: unknown[]; value: unknown; id: string }[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await server.getEvents(
      cursor
        ? { cursor, filters: [transfers, filters[1]!], limit: 1000 }
        : { startLedger, filters: [transfers, filters[1]!], limit: 1000 },
    );
    for (const e of page.events) {
      seen.push({
        tx: e.txHash,
        token: e.contractId!.toString(),
        topics: e.topic.map((t) => scValToNative(t)),
        value: scValToNative(e.value),
        id: e.id,
      });
    }
    // Pages can be empty before the end, so follow the cursor to the tip.
    if (!page.cursor || page.cursor === cursor) break;
    cursor = page.cursor;
    if (page.events.length === 0 && ledgerOf(cursor) >= page.latestLedger) break;
  }

  const own = seen.filter((e) => e.token === net.contract);
  const selfCredited = new Set(
    own
      .filter((e) => e.topics[0] === "deposited" || e.topics[0] === "cctp_deposited")
      .map((e) => e.tx),
  );
  const credited = new Set(
    own
      .filter((e) => e.topics[0] === "transfer_credited")
      .map((e) => toHex(e.topics[2] as Uint8Array)),
  );
  return seen
    .filter((e) => e.token !== net.contract && !selfCredited.has(e.tx))
    .flatMap((e) => {
      const value = e.value as { amount: bigint; to_muxed_id?: bigint } | bigint;
      if (typeof value === "bigint" || value.to_muxed_id === undefined) return [];
      const transfer = sha256(new TextEncoder().encode(e.id));
      if (credited.has(toHex(transfer))) return [];
      return [
        { account: BigInt(value.to_muxed_id), token: e.token, amount: value.amount, transfer },
      ];
    });
}

/** The ledger of an event cursor, whose first part is a TOID. */
function ledgerOf(cursor: string): number {
  return Number(BigInt(cursor.split("-")[0]!) >> 32n);
}
