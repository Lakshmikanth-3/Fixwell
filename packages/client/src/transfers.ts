import { sha256 } from "@noble/hashes/sha2.js";

import type { FixwellClient } from "./contract.ts";
import { readEvents, symbolTopic } from "./events.ts";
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
  const { net } = client;
  const to = client.contractScVal().toXDR("base64");
  const seen = await readEvents(client, [
    // Circle's USDC is busy on testnet, so only ask for transfers to the contract.
    {
      type: "contract",
      contractIds: [net.usdc.contract, net.eurc.contract],
      topics: [[symbolTopic("transfer"), "*", to, "*"]],
    },
    { type: "contract", contractIds: [net.contract] },
  ]);

  const own = seen.filter((e) => e.contract === net.contract);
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
    .filter((e) => e.contract !== net.contract && !selfCredited.has(e.tx))
    .flatMap((e) => {
      const value = e.value as { amount: bigint; to_muxed_id?: bigint } | bigint;
      if (typeof value === "bigint" || value.to_muxed_id === undefined) return [];
      const transfer = sha256(new TextEncoder().encode(e.id));
      if (credited.has(toHex(transfer))) return [];
      return [
        { account: BigInt(value.to_muxed_id), token: e.contract, amount: value.amount, transfer },
      ];
    });
}
