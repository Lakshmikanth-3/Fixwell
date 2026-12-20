/** Helpers shared by the command line scripts. */
import { styleText } from "node:util";
import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Operation,
  TransactionBuilder,
  type xdr,
} from "@stellar/stellar-sdk";

import { type Deployment, formatUnits, keypairSigner, PqKey, TESTNET } from "@fixwell/client";

export const net: Deployment = TESTNET;
export const horizon = new Horizon.Server(net.horizonUrl);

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

/** Submits classic operations and returns the transaction hash. */
export async function classic(keypair: Keypair, operations: xdr.Operation[]): Promise<string> {
  const source = await horizon.loadAccount(keypair.publicKey());
  const builder = new TransactionBuilder(source, {
    fee: (Number(BASE_FEE) * 100).toString(),
    networkPassphrase: net.passphrase,
  });
  for (const op of operations) builder.addOperation(op);
  const tx = builder.setTimeout(60).build();
  tx.sign(keypair);
  return (await horizon.submitTransaction(tx)).hash;
}

export async function fundWithFriendbot(publicKey: string) {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${net.friendbotUrl}/?addr=${publicKey}`);
    if (res.ok) return;
    if (attempt === 4) throw new Error(`Friendbot: HTTP ${res.status}`);
    await sleep(3000 * attempt);
  }
}

export const usdcAsset = () => new Asset(net.usdc.code, net.usdc.issuer);
export const eurcAsset = () => new Asset(net.eurc.code, net.eurc.issuer);

/** Buys `amount` of an asset on the testnet DEX. */
export function buy(destination: string, asset: Asset, amount: string, via: Asset[] = []) {
  return Operation.pathPaymentStrictReceive({
    sendAsset: Asset.native(),
    sendMax: "4000",
    destination,
    destAsset: asset,
    destAmount: amount,
    path: via,
  });
}

export interface Actor {
  name: string;
  keypair: Keypair;
  signer: ReturnType<typeof keypairSigner>;
  pq: PqKey;
}

/** A fresh account with XLM and trustlines for both currencies. */
export async function newActor(name: string): Promise<Actor> {
  const keypair = Keypair.random();
  await fundWithFriendbot(keypair.publicKey());
  await classic(keypair, [
    Operation.changeTrust({ asset: usdcAsset() }),
    Operation.changeTrust({ asset: eurcAsset() }),
  ]);
  return {
    name,
    keypair,
    signer: keypairSigner(keypair, net.passphrase),
    pq: PqKey.random(),
  };
}
