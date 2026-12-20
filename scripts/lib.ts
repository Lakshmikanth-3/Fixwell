/** Helpers shared by the command line scripts. */
import { styleText } from "node:util";
import type { Keypair } from "@stellar/stellar-sdk";

import {
  createFundedAccount,
  type Deployment,
  formatUnits,
  keypairSigner,
  PqKey,
  TESTNET,
  type TxSigner,
} from "@fixwell/client";

export const net: Deployment = TESTNET;

export const step = (text: string) => console.log(styleText("bold", `\n${text}`));
export const info = (text: string) => console.log(`  ${text}`);
export const txLink = (hash: string) => `${net.explorerUrl}/tx/${hash}`;
export const rate = (value: bigint) => formatUnits(value, 4);
export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
export const nowSeconds = () => BigInt(Math.floor(Date.now() / 1000));

export async function waitUntil(time: bigint, why: string) {
  // Allow for the ledger clock running slightly behind this computer.
  const seconds = Number(time - nowSeconds()) + 6;
  if (seconds <= 0) return;
  info(`waiting ${seconds} s ${why}`);
  await sleep(seconds * 1000);
}

export interface Actor {
  name: string;
  keypair: Keypair;
  signer: TxSigner;
  pq: PqKey;
}

export async function newActor(
  name: string,
  want: { usdc: string; eurc?: string },
): Promise<Actor> {
  const keypair = await createFundedAccount(net, want);
  return { name, keypair, signer: keypairSigner(keypair, net.passphrase), pq: PqKey.random() };
}
