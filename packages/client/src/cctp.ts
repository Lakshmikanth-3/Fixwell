import { StrKey } from "@stellar/stellar-sdk";

import { depositAddress } from "./contract.ts";

export const STELLAR_DOMAIN = 27;
/** CCTP finality threshold for a standard transfer. */
export const FINALIZED = 2000;

export interface BurnArguments {
  destinationDomain: number;
  mintRecipient: `0x${string}`;
  destinationCaller: `0x${string}`;
  minFinalityThreshold: number;
  hookData: `0x${string}`;
}

const hex = (bytes: Uint8Array): `0x${string}` =>
  `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;

/**
 * Arguments for `depositForBurnWithHook` on the source chain that fund a
 * Fixwell account. Only the Fixwell contract can complete the transfer, so
 * mint and credit cannot be separated.
 */
export function burnArguments(contract: string, account: bigint): BurnArguments {
  const id = hex(StrKey.decodeContract(contract));
  return {
    destinationDomain: STELLAR_DOMAIN,
    mintRecipient: id,
    destinationCaller: id,
    minFinalityThreshold: FINALIZED,
    hookData: hex(new TextEncoder().encode(depositAddress(contract, account))),
  };
}

export interface AttestedMessage {
  message: Uint8Array;
  attestation: Uint8Array;
}

const bytes = (text: string) =>
  Uint8Array.from(text.replace(/^0x/, "").match(/../g) ?? [], (b) => parseInt(b, 16));

/** Circle's attestation for a burn, or undefined while it is pending. */
export async function attestation(
  irisUrl: string,
  sourceDomain: number,
  transactionHash: string,
): Promise<AttestedMessage | undefined> {
  const res = await fetch(
    `${irisUrl}/v2/messages/${sourceDomain}?transactionHash=${transactionHash}`,
  );
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`Circle attestation service: HTTP ${res.status}`);
  const { messages } = (await res.json()) as {
    messages?: { status: string; message: string; attestation: string }[];
  };
  const found = messages?.[0];
  if (found?.status !== "complete") return undefined;
  return { message: bytes(found.message), attestation: bytes(found.attestation) };
}
