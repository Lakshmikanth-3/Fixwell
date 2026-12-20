/**
 * Shows what each price source answers right now, using the same calls as the
 * price guard: testnet through the deployed contract, and the mainnet sources
 * a production deployment would use, where RedStone publishes EURC.
 */
import {
  Account,
  Address,
  Networks,
  Operation,
  rpc,
  scValToNative,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";

import { FixwellClient, QuoteStatus } from "@fixwell/client";
import { info, net, nowSeconds, rate, step } from "./lib.ts";

const mainnet = new rpc.Server(process.env.MAINNET_RPC_URL ?? "https://mainnet.sorobanrpc.com");

async function read<T>(contract: string, name: string, args: xdr.ScVal[]): Promise<T> {
  const source = new Account(StrKey.encodeEd25519PublicKey(new Uint8Array(32)), "0");
  const tx = new TransactionBuilder(source, { fee: "100", networkPassphrase: Networks.PUBLIC })
    .addOperation(Operation.invokeContractFunction({ contract, function: name, args }))
    .setTimeout(60)
    .build();
  const sim = await mainnet.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error.split("\n")[0]);
  return scValToNative(sim.result!.retval) as T;
}

const variant = (tag: string, value: xdr.ScVal) =>
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(tag), value]);
const other = (symbol: string) => variant("Other", xdr.ScVal.scvSymbol(symbol));
const stellar = (contract: string) => variant("Stellar", new Address(contract).toScVal());

interface Print {
  value: bigint;
  timestamp: bigint;
}

async function sep40(contract: string, asset: xdr.ScVal): Promise<Print> {
  const records = await read<{ price: bigint; timestamp: bigint }[]>(contract, "prices", [
    asset,
    xdr.ScVal.scvU32(20),
  ]);
  const newest = records.reduce((a, b) => (b.timestamp > a.timestamp ? b : a));
  return { value: newest.price, timestamp: newest.timestamp };
}

async function chainlink(id: string): Promise<Print> {
  const proxy = "CDQBHEUGLDHMSUHG4IH33RJBUTMNCZOT4JIAQR4WZFRDZW6DR6S32ZLZ";
  const dataId = xdr.ScVal.scvBytes(Buffer.from(id.padEnd(64, "0"), "hex"));
  const round = await read<{ answer: bigint; timestamp: bigint }>(proxy, "latest_round", [
    dataId,
    xdr.ScVal.scvU32(18),
  ]);
  return { value: round.answer, timestamp: round.timestamp };
}

const REFLECTOR_FX = "CBKGPWGKSKZF52CFHMTRR23TBWTPMRDIYZ4O2P5VS65BMHYH4DXMCJZC";
const REDSTONE = "CBMGLKUQZVSAIL5CPDDAWSUY7MAKXISHMOZEVLMBUWBMFGHRJSR4WYRF";
const EURC = "CDTKPWPLOURQA2SGTKTUQOWRCBZEORB4BWBOMJ3D3ZTQQSGE5F6JBQLV";
const USDC = "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75";

const sources: [name: string, base: () => Promise<Print>, quote: () => Promise<Print>][] = [
  [
    "reflector_fx",
    () => sep40(REFLECTOR_FX, other("EUR")),
    async () => ({ value: 10n ** 14n, timestamp: nowSeconds() }),
  ],
  ["redstone", () => sep40(REDSTONE, stellar(EURC)), () => sep40(REDSTONE, stellar(USDC))],
  ["chainlink", () => chainlink("01962615c3000332"), () => chainlink("01a80ff216000332")],
];

const line = (name: string, value: bigint, at: bigint, note = "") =>
  info(`${name.padEnd(14)} ${rate(value).padEnd(10)} ${nowSeconds() - at} s old ${note}`);

step("Testnet, through the deployed contract");
const price = await new FixwellClient(net).price();
for (const q of price.quotes) {
  const status = Object.keys(QuoteStatus)[q.status];
  line(q.name, q.rate, q.timestamp, status);
}
info(`median         ${rate(price.rate)}`);

step("Mainnet, the sources a production deployment would use");
for (const [name, base, quote] of sources) {
  try {
    const [b, q] = await Promise.all([base(), quote()]);
    const at = b.timestamp < q.timestamp ? b.timestamp : q.timestamp;
    line(name, (b.value * 10_000_000n) / q.value, at);
  } catch (e) {
    info(`${name.padEnd(14)} ${(e as Error).message}`);
  }
}
