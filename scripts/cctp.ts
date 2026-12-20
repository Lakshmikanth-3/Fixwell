/**
 * Funds a Fixwell account with USDC from another chain through Circle CCTP v2.
 *
 * To run without any outside funds, it first sends USDC it buys on the Stellar
 * DEX to Arc testnet (where USDC also pays for gas), then brings part of it
 * back, straight into a Fixwell account. Takes about two minutes.
 */
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  erc20Abi,
  formatUnits as formatEvm,
  http,
  parseAbi,
} from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { Address, nativeToScVal, Operation, xdr } from "@stellar/stellar-sdk";

import {
  attestation,
  burnArguments,
  depositAddress,
  FINALIZED,
  FixwellClient,
  formatUnits,
  ONE,
  STELLAR_DOMAIN,
} from "@fixwell/client";
import { buy, classic, info, net, newActor, sleep, step, txLink, usdcAsset } from "./lib.ts";

const IRIS = "https://iris-api-sandbox.circle.com";
const STELLAR_MESSENGER = "CDNG7HXAPBWICI2E3AUBP3YZWZELJLYSB6F5CC7WLDTLTHVM74SLRTHP";
const ARC_DOMAIN = 26;
const ARC_MESSENGER = "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA";
const ARC_USDC = "0x3600000000000000000000000000000000000000";
/** Asks Circle's Forwarding Service to submit the mint: "cctp-forward", version 0. */
const FORWARD_HOOK = Buffer.concat([Buffer.from("cctp-forward"), Buffer.alloc(20)]);

const arc = defineChain({
  id: 5042002,
  name: "Arc Testnet",
  nativeCurrency: { name: "USDC", symbol: "USDC", decimals: 18 },
  rpcUrls: { default: { http: ["https://rpc.testnet.arc.io"] } },
});
const messengerAbi = parseAbi([
  "function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)",
]);

async function until<T>(what: string, read: () => Promise<T | undefined>): Promise<T> {
  info(`waiting for ${what}`);
  for (let i = 0; i < 120; i++) {
    const value = await read();
    if (value !== undefined) return value;
    await sleep(5000);
  }
  throw new Error(`Gave up waiting for ${what}`);
}

const client = new FixwellClient(net);

step("1. A company opens a Fixwell account");
const company = await newActor("company");
await classic(company.keypair, [buy(company.signer.publicKey, usdcAsset(), "20")]);
const account = (await client.register(company.signer, company.pq)).result;
info(`deposit address ${depositAddress(net.contract, account)}`);

step("2. Preparation: 20 USDC leave Stellar for Arc testnet");
const evm = privateKeyToAccount(generatePrivateKey());
const quotes = (await (
  await fetch(`${IRIS}/v2/burn/USDC/fees/${STELLAR_DOMAIN}/${ARC_DOMAIN}?forward=true`)
).json()) as { finalityThreshold: number; forwardFee: { med: number } }[];
const forwardFee = quotes.find((q) => q.finalityThreshold === FINALIZED)!.forwardFee.med;
const { sequence } = await client.server.getLatestLedger();
const call = (contract: string, name: string, args: xdr.ScVal[]) =>
  Operation.invokeContractFunction({ contract, function: name, args });
const me = new Address(company.signer.publicKey).toScVal();
const i128 = (value: bigint) => nativeToScVal(value, { type: "i128" });
await client.submit(
  company.signer,
  "approve",
  call(net.usdc.contract, "approve", [
    me,
    new Address(STELLAR_MESSENGER).toScVal(),
    i128(20n * ONE),
    xdr.ScVal.scvU32(sequence + 200),
  ]),
);
const out = await client.submit(
  company.signer,
  "burn",
  call(STELLAR_MESSENGER, "deposit_for_burn_with_hook", [
    me,
    i128(20n * ONE),
    xdr.ScVal.scvU32(ARC_DOMAIN),
    xdr.ScVal.scvBytes(Buffer.from(evm.address.slice(2).padStart(64, "0"), "hex")),
    new Address(net.usdc.contract).toScVal(),
    xdr.ScVal.scvBytes(Buffer.alloc(32)),
    i128(BigInt(Math.ceil(forwardFee * 1.2)) * 10n),
    xdr.ScVal.scvU32(FINALIZED),
    xdr.ScVal.scvBytes(FORWARD_HOOK),
  ]),
);
info(`burn on Stellar: ${txLink(out.hash)}`);

const reader = createPublicClient({ chain: arc, transport: http() });
const wallet = createWalletClient({ chain: arc, transport: http(), account: evm });
const held = await until("the USDC on Arc", async () => {
  const value = await reader.readContract({
    address: ARC_USDC,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [evm.address],
  });
  return value > 0n ? value : undefined;
});
info(`${formatEvm(held, 6)} USDC arrived`);

step("3. The company sends 15 USDC from Arc straight to its Fixwell account");
const amount = 15_000_000n;
const approval = await wallet.writeContract({
  address: ARC_USDC,
  abi: erc20Abi,
  functionName: "approve",
  args: [ARC_MESSENGER, amount],
});
await reader.waitForTransactionReceipt({ hash: approval });
const burn = burnArguments(net.contract, account);
const burnHash = await wallet.writeContract({
  address: ARC_MESSENGER,
  abi: messengerAbi,
  functionName: "depositForBurnWithHook",
  args: [
    amount,
    burn.destinationDomain,
    burn.mintRecipient,
    ARC_USDC,
    burn.destinationCaller,
    0n,
    burn.minFinalityThreshold,
    burn.hookData,
  ],
});
const receipt = await reader.waitForTransactionReceipt({ hash: burnHash });
if (receipt.status !== "success") throw new Error(`Burn failed on Arc: ${burnHash}`);
info(`burn on Arc: https://explorer.testnet.arc.io/tx/${burnHash}`);

const attested = await until("Circle's attestation", () => attestation(IRIS, ARC_DOMAIN, burnHash));

step("4. Fixwell completes the transfer and credits the account in one transaction");
const landed = await client.depositCctp(company.signer, attested.message, attested.attestation);
info(`deposit_cctp: ${txLink(landed.hash)}`);
const balance = await client.balance(account);
info(`account ${account} now has ${formatUnits(balance.usdc)} USDC`);
if (balance.usdc !== amount * 10n) process.exit(1);
