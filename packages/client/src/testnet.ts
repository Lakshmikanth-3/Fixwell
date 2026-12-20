/** Testnet accounts with test money, for demos. */
import {
  Asset,
  BASE_FEE,
  Horizon,
  Keypair,
  Operation,
  TransactionBuilder,
  type xdr,
} from "@stellar/stellar-sdk";

import type { Deployment } from "./network.ts";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function fundWithFriendbot(net: Deployment, publicKey: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${net.friendbotUrl}/?addr=${publicKey}`);
    if (res.ok) return;
    if (attempt === 4) throw new Error(`Friendbot: HTTP ${res.status}`);
    await sleep(3000 * attempt);
  }
}

/** Submits classic operations and returns the transaction hash. */
export async function submitClassic(
  net: Deployment,
  keypair: Keypair,
  operations: xdr.Operation[],
): Promise<string> {
  const horizon = new Horizon.Server(net.horizonUrl);
  const builder = new TransactionBuilder(await horizon.loadAccount(keypair.publicKey()), {
    fee: (Number(BASE_FEE) * 100).toString(),
    networkPassphrase: net.passphrase,
  });
  for (const op of operations) builder.addOperation(op);
  const tx = builder.setTimeout(60).build();
  tx.sign(keypair);
  return (await horizon.submitTransaction(tx)).hash;
}

/** A new account with XLM from Friendbot that buys its USDC and EURC on the testnet DEX. */
export async function createFundedAccount(
  net: Deployment,
  want: { usdc: string; eurc?: string },
): Promise<Keypair> {
  const keypair = Keypair.random();
  const destination = keypair.publicKey();
  await fundWithFriendbot(net, destination);
  const usdc = new Asset(net.usdc.code, net.usdc.issuer);
  const eurc = new Asset(net.eurc.code, net.eurc.issuer);
  const buy = (destAsset: Asset, destAmount: string, path: Asset[]) =>
    Operation.pathPaymentStrictReceive({
      sendAsset: Asset.native(),
      sendMax: "4000",
      destination,
      destAsset,
      destAmount,
      path,
    });
  await submitClassic(net, keypair, [
    Operation.changeTrust({ asset: usdc }),
    Operation.changeTrust({ asset: eurc }),
    buy(usdc, want.usdc, []),
    ...(want.eurc ? [buy(eurc, want.eurc, [usdc])] : []),
  ]);
  return keypair;
}
