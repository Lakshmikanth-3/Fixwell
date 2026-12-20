import { type rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

import type { FixwellClient } from "./contract.ts";

export interface ChainEvent {
  id: string;
  tx: string;
  ledger: number;
  /** Ledger close time, ISO 8601. */
  at: string;
  contract: string;
  topics: unknown[];
  value: unknown;
}

export const symbolTopic = (name: string) => xdr.ScVal.scvSymbol(name).toXDR("base64");

/** Every matching event the RPC still has, oldest first. It keeps about a week. */
export async function readEvents(
  client: FixwellClient,
  filters: rpc.Api.EventFilter[],
): Promise<ChainEvent[]> {
  const { server, net } = client;
  const { oldestLedger } = await server.getHealth();
  // One spare ledger, because the oldest can expire before the next request.
  const startLedger = Math.max(oldestLedger + 1, net.deployedAtLedger);
  const events: ChainEvent[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await server.getEvents(
      cursor ? { cursor, filters, limit: 1000 } : { startLedger, filters, limit: 1000 },
    );
    for (const e of page.events) {
      events.push({
        id: e.id,
        tx: e.txHash,
        ledger: e.ledger,
        at: e.ledgerClosedAt,
        contract: e.contractId!.toString(),
        topics: e.topic.map((t) => scValToNative(t) as unknown),
        value: scValToNative(e.value) as unknown,
      });
    }
    // A page covers a limited range and can be empty, so continue to the tip.
    const done =
      !page.cursor || page.cursor === cursor || ledgerOf(page.cursor) >= page.latestLedger;
    if (done && page.events.length < 1000) return events;
    cursor = page.cursor;
  }
}

/** The first part of an event cursor holds the ledger in its upper 32 bits. */
const ledgerOf = (cursor: string) => Number(BigInt(cursor.split("-")[0]!) >> 32n);

const FORWARD_EVENTS = [
  "forward_status",
  "margin_called",
  "margin_added",
  "margin_paid",
  "fixed",
  "delivered",
];

/** What happened to one forward, with transaction hashes. */
export function forwardHistory(client: FixwellClient, id: bigint): Promise<ChainEvent[]> {
  const topic = xdr.ScVal.scvU64(id).toXDR("base64");
  // The RPC allows five topic lists per filter.
  const lists = FORWARD_EVENTS.map((name) => [symbolTopic(name), topic]);
  const filter = (topics: string[][]): rpc.Api.EventFilter => ({
    type: "contract",
    contractIds: [client.net.contract],
    topics,
  });
  return readEvents(client, [filter(lists.slice(0, 5)), filter(lists.slice(5))]);
}
