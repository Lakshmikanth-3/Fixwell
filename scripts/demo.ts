/**
 * The whole life of a forward on testnet, with fresh accounts and no setup.
 * Takes about four minutes, most of it waiting for the fixing time.
 *
 * With --default the seller never delivers, which adds about ten minutes.
 */
import { writeFileSync } from "node:fs";

import {
  ContractError,
  depositAddress,
  FixwellClient,
  formatUnits,
  ledgerClose,
  ONE,
  parseUnits,
  QuoteStatus,
  Side,
  Status,
  type Terms,
} from "@fixwell/client";
import {
  type Actor,
  buy,
  classic,
  eurcAsset,
  info,
  net,
  newActor,
  nowSeconds,
  rate,
  step,
  txLink,
  usdcAsset,
  waitUntil,
} from "./lib.ts";

const sellerDefaults = process.argv.includes("--default");
const client = new FixwellClient(net);
const config = await client.config();
const nameOf = <T extends Record<string, number>>(values: T, value: number) =>
  Object.keys(values).find((key) => values[key] === value);
const record: Record<string, string> = {};
const done = (label: string, hash: string) => {
  record[label] = hash;
  info(`${label}: ${txLink(hash)}`);
};

async function balances(actor: Actor, account: bigint) {
  const b = await client.balance(account);
  info(`${actor.name}: ${formatUnits(b.usdc)} USDC, ${formatUnits(b.eurc)} EURC`);
}

step("1. Two companies get testnet accounts, currencies and ML-DSA keys");
info(`contract ${net.contract}`);
const [importer, exporter] = await Promise.all([newActor("importer"), newActor("exporter")]);
await classic(importer.keypair, [buy(importer.signer.publicKey, usdcAsset(), "300")]);
await classic(exporter.keypair, [
  buy(exporter.signer.publicKey, usdcAsset(), "50"),
  buy(exporter.signer.publicKey, eurcAsset(), "100", [usdcAsset()]),
]);
const [buyer, seller] = await Promise.all([
  client.register(importer.signer, importer.pq),
  client.register(exporter.signer, exporter.pq),
]);
const buyerId = buyer.result;
const sellerId = seller.result;
done("register importer", buyer.hash);
done("register exporter", seller.hash);

step("2. Each funds its own muxed deposit address");
info(`importer ${depositAddress(net.contract, buyerId)}`);
info(`exporter ${depositAddress(net.contract, sellerId)}`);
const [d1, d2] = await Promise.all([
  client.deposit(importer.signer, net.usdc.contract, buyerId, 300n * ONE),
  client.deposit(exporter.signer, net.usdc.contract, sellerId, 50n * ONE),
]);
done("deposit 300 USDC", d1.hash);
done("deposit 50 USDC", d2.hash);
const d3 = await client.deposit(exporter.signer, net.eurc.contract, sellerId, 100n * ONE);
done("deposit 100 EURC", d3.hash);

step("3. The importer offers to buy 100 EURC at 1.07, the exporter accepts");
const fixingTime = nowSeconds() + 60n;
const terms: Terms = {
  maker_side: Side.Buyer,
  notional: 100n * ONE,
  rate: parseUnits("1.07"),
  offer_expiry: fixingTime,
  fixing_time: fixingTime,
  deliver_by: fixingTime + config.fix_window + 60n,
  taker: sellerId,
};
const opened = await client.open(importer.signer, importer.pq, buyerId, terms);
const id = opened.result;
done(`open forward ${id}`, opened.hash);
done("accept", (await client.accept(exporter.signer, exporter.pq, sellerId, id, terms)).hash);
await balances(importer, buyerId);
await balances(exporter, sellerId);

step(`4. The rate is fixed as of ${new Date(Number(fixingTime) * 1000).toISOString()}`);
await waitUntil(fixingTime + config.fix_delay, "for the fixing time and the feeds");
// Anyone may record a fixing. Here the exporter pays for the transaction.
const fixed = await client.fix(exporter.signer, id);
const fixing = fixed.result;
done("fix", fixed.hash);
for (const q of fixing.price.quotes) {
  const age = fixing.price.as_of - q.timestamp;
  info(`${q.name.padEnd(14)} ${rate(q.rate)}  ${nameOf(QuoteStatus, q.status)}, ${age} s old`);
}
info(`median         ${rate(fixing.price.rate)}`);
const close = await ledgerClose(net, fixing.ledger);
info(`ledger ${close.sequence} closed at ${new Date(Number(close.closeTimeMs)).toISOString()}`);
info(`header hash verified: ${close.hash}`);

step("5. Settlement is signed with ML-DSA-44 and relayed by somebody else");
const fixingRate = fixing.price.rate;
const deliver = async (actor: Actor, account: bigint, relayer: Actor) => {
  const proof = client.signDelivery(actor.pq, account, id, fixingRate);
  const args = { account, id, fixing_rate: fixingRate, proof };
  // The relayer needs the signature, not the key. One changed bit is refused.
  const tampered = proof.sig.slice();
  tampered[100]! ^= 1;
  const refusal = await client
    .deliver(relayer.signer, { ...args, proof: { ...proof, sig: tampered } })
    .then(
      () => "ACCEPTED, this is a bug",
      (e: unknown) =>
        e instanceof ContractError && e.message.includes("Crypto") ? "refused" : `unexpected: ${e}`,
    );
  info(`${actor.name}'s ${proof.sig.length} byte signature with one bit changed: ${refusal}`);
  const sent = await client.deliver(relayer.signer, args);
  done(`${actor.name} delivers, sent by ${relayer.name}`, sent.hash);
};
await deliver(importer, buyerId, exporter);
if (sellerDefaults) {
  await waitUntil(terms.deliver_by, "for the delivery deadline to pass");
  done("close out", (await client.closeOut(importer.signer, id)).hash);
} else {
  await deliver(exporter, sellerId, importer);
}
const final = await client.forward(id);
info(`forward ${id} is ${nameOf(Status, final.status)}`);
await balances(importer, buyerId);
await balances(exporter, sellerId);

if (!sellerDefaults) {
  step("6. The importer withdraws its euros");
  const out = await client.withdraw(importer.signer, importer.pq, {
    account: buyerId,
    token: net.eurc.contract,
    to: importer.signer.publicKey,
    amount: 100n * ONE,
  });
  done("withdraw 100 EURC", out.hash);
}

const file = `.demo-forward-${id}.json`;
writeFileSync(
  file,
  `${JSON.stringify({ contract: net.contract, forward: String(id), ...record }, null, 2)}\n`,
);
step(`Done. Transaction hashes are in ${file}`);
const expected = sellerDefaults ? Status.ClosedOut : Status.Settled;
if (final.status !== expected) process.exit(1);
