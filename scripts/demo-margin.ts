/**
 * A margin call and a liquidation on testnet. Takes about a minute.
 *
 * The market will not move on request, so the two forwards are agreed far from
 * the market rate instead. The buyer then has a loss from the start.
 */
import { FixwellClient, formatUnits, ONE, Side, Status } from "@fixwell/client";
import { type Actor, info, net, newActor, nowSeconds, rate, step, txLink } from "./lib.ts";

const client = new FixwellClient(net);
const config = await client.config();
const done = (label: string, hash: string) => info(`${label}: ${txLink(hash)}`);

step("1. Two companies with 100 USDC each");
const [importer, exporter] = await Promise.all([
  newActor("importer", { usdc: "100" }),
  newActor("exporter", { usdc: "100" }),
]);
const join = async (actor: Actor) => {
  const account = (await client.register(actor.signer, actor.pq)).result;
  await client.deposit(actor.signer, net.usdc.contract, account, 100n * ONE);
  return account;
};
const [buyerId, sellerId] = await Promise.all([join(importer), join(exporter)]);
const spot = (await client.price()).rate;
info(`market rate ${rate(spot)}`);

/** The importer agrees to buy 100 EURC at `percent` of the market rate. */
async function lock(percent: bigint): Promise<bigint> {
  const fixing_time = nowSeconds() + 3600n;
  const terms = {
    maker_side: Side.Buyer,
    notional: 100n * ONE,
    rate: (spot * percent) / 100n,
    offer_expiry: fixing_time,
    fixing_time,
    deliver_by: fixing_time + config.fix_window + 3600n,
    taker: sellerId,
  };
  const opened = await client.open(importer.signer, importer.pq, buyerId, terms);
  const id = opened.result;
  done(`open forward ${id} at ${rate(terms.rate)}`, opened.hash);
  const accepted = await client.accept(exporter.signer, exporter.pq, sellerId, id, terms);
  done("accept", accepted.hash);
  return id;
}

step("2. 3% above the market: the loss eats into the margin, so there is a margin call");
const called = await lock(103n);
const marked = await client.mark(exporter.signer, called);
done("mark", marked.hash);
const call = marked.result;
if (!call) throw new Error("Expected a margin call");
info(`the buyer owes ${formatUnits(call.amount)} USDC within ${config.cure_period} s`);
const topUp = await client.topUp(importer.signer, importer.pq, buyerId, called, call.amount);
done("top up", topUp.hash);
const again = await client.mark(exporter.signer, called);
done("mark again", again.hash);
info(again.result ? "still called" : "the call is cured");

step("3. 10% above the market: the loss exceeds the margin, so anybody can liquidate");
const sunk = await lock(110n);
const liquidated = await client.liquidate(exporter.signer, sunk);
done("liquidate", liquidated.hash);
const { status } = await client.forward(sunk);
for (const [actor, account] of [
  [importer, buyerId],
  [exporter, sellerId],
] as const) {
  info(`${actor.name}: ${formatUnits((await client.balance(account)).usdc)} USDC free`);
}

const passed = !again.result && status === Status.Liquidated;
step(passed ? "Done" : "Failed: not the expected result");
process.exitCode = passed ? 0 : 1;
