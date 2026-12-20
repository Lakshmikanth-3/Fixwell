/**
 * Does the work anyone may do for the contract: records fixings, marks and
 * liquidates forwards, closes out missed deliveries. Run it with
 *
 *   npm run keeper            one pass
 *   npm run keeper -- --watch a pass every 30 seconds
 *
 * KEEPER_SECRET pays the fees; without it a testnet account is created. If the
 * key is the contract's attributor, plain transfers sent to muxed deposit
 * addresses are credited too.
 */
import { Keypair } from "@stellar/stellar-sdk";

import {
  ContractError,
  FixwellClient,
  formatUnits,
  fundWithFriendbot,
  incomingTransfers,
  keypairSigner,
  Status,
} from "@fixwell/client";
import { info, net, nowSeconds, sleep, txLink } from "./lib.ts";

const client = new FixwellClient(net);
const config = await client.config();

const secret = process.env.KEEPER_SECRET;
const keypair = secret ? Keypair.fromSecret(secret) : Keypair.random();
if (!secret) await fundWithFriendbot(net, keypair.publicKey());
const signer = keypairSigner(keypair, net.passphrase);
const isAttributor = signer.publicKey === config.attributor;
info(`keeper ${signer.publicKey}${isAttributor ? " (attributor)" : ""}`);

async function attempt(label: string, send: () => Promise<{ hash: string }>) {
  try {
    info(`${label}: ${txLink((await send()).hash)}`);
  } catch (e) {
    if (!(e instanceof ContractError)) throw e;
    info(`${label}: ${e.code ?? e.message}`);
  }
}

/** The one thing a forward needs right now, if any. */
async function tend(id: bigint, forward: Awaited<ReturnType<typeof client.forward>>) {
  const now = nowSeconds();
  const { fixing_time, deliver_by } = forward.terms;
  if (forward.status === Status.Active && now < fixing_time) {
    const call = forward.margin_call[0];
    if (call && now > call.deadline) {
      await attempt(`liquidate ${id}`, () => client.liquidate(signer, id));
    } else {
      await attempt(`mark ${id}`, () => client.mark(signer, id));
    }
  } else if (
    forward.status === Status.Active &&
    now >= fixing_time + config.fix_delay &&
    now <= fixing_time + config.fix_window
  ) {
    await attempt(`fix ${id}`, () => client.fix(signer, id));
  } else if (
    (forward.status === Status.Active || forward.status === Status.Fixed) &&
    now > deliver_by
  ) {
    await attempt(`close out ${id}`, () => client.closeOut(signer, id));
  }
}

async function creditTransfers() {
  for (const t of await incomingTransfers(client)) {
    await attempt(`credit ${formatUnits(t.amount)} to account ${t.account}`, () =>
      client.creditTransfer(signer, t),
    );
  }
}

for (;;) {
  for (const { id, forward } of await client.forwards()) await tend(id, forward);
  if (isAttributor) await creditTransfers();
  if (!process.argv.includes("--watch")) break;
  await sleep(30_000);
}
