/** Ways to abuse Fixwell, each run against the deployed contract. */
import {
  ContractError,
  depositAddress,
  type FixwellClient,
  type Forward,
  ONE,
  PqKey,
  Status,
} from "@fixwell/client";
import { errorText } from "./errors.ts";

export interface Target {
  client: FixwellClient;
  forwards: { id: bigint; forward: Forward }[];
  /** The signed-in account. Some attacks need a key that is really registered. */
  own: { id: bigint; nonce: bigint; owner: string; key: PqKey } | undefined;
}

export interface Scenario {
  title: string;
  attack: string;
  setup: string;
  /** The refusal that proves the point; undefined if the call has to succeed. */
  expected: string | undefined;
  /** What the expected answer means, in plain words. */
  meaning: string;
  needsAccount?: boolean;
  run: (target: Target) => Promise<unknown>;
}

export type Outcome =
  { kind: "accepted" } | { kind: "refused"; code: string } | { kind: "failed"; message: string };

/** The host verifies ML-DSA itself, so a bad signature is a host error. */
const BAD_SIGNATURE = "Crypto, InvalidInput";

const settled = ({ forwards }: Target) => {
  const found = forwards.findLast(({ forward: f }) => f.status === Status.Settled);
  if (!found) throw new Error("This needs a settled forward, and there is none yet.");
  return found;
};

const own = (target: Target) => {
  if (!target.own) throw new Error("This needs an account with its key in this browser.");
  return target.own;
};

const withdrawal = (target: Target, amount: bigint) => {
  const { id, owner } = own(target);
  return { account: id, token: target.client.net.usdc.contract, to: owner, amount };
};

export const SCENARIOS: Scenario[] = [
  {
    title: "Stolen wallet",
    attack:
      "A thief has the wallet's Stellar key and withdraws, signing with an ML-DSA key of their own.",
    setup: "Account 1 is the victim. A dry run takes its wallet approval as given.",
    expected: "WrongPqKey",
    meaning:
      "The withdrawal is not signed with the account's own post-quantum key, so the wallet key alone is not enough.",
    run: ({ client }) => {
      const args = {
        account: 1n,
        token: client.net.usdc.contract,
        to: client.net.usdc.issuer,
        amount: ONE,
      };
      return client.dryRun("withdraw", {
        ...args,
        proof: client.signProof(PqKey.random(), "withdraw", args, 0n),
      });
    },
  },
  {
    title: "Rewritten price",
    attack:
      "Somebody records a second fixing for a settled forward, to get a price that suits them.",
    setup: "The newest settled forward on testnet.",
    expected: "WrongStatus",
    meaning: "The forward already has its fixing. A price, once recorded, can never be replaced.",
    run: (t) => t.client.dryRun("fix", { id: settled(t).id }),
  },
  {
    title: "Seized margin",
    attack: "Somebody liquidates a forward that has already settled, to take its margin again.",
    setup: "The newest settled forward on testnet.",
    expected: "WrongStatus",
    meaning:
      "The forward is settled and its margin already returned. There is nothing left to seize.",
    run: (t) => t.client.dryRun("liquidate", { id: settled(t).id }),
  },
  {
    title: "Invented deposit",
    attack:
      "The trusted keeper turns rogue and credits an account with a transfer that never came.",
    setup: "The keeper's own approval is taken as given. It reports 1,000,000 USDC.",
    expected: "ExceedsUnattributed",
    meaning: "The contract only credits money it has really received and not yet given to anyone.",
    run: ({ client }) =>
      client.dryRun("credit_transfer", {
        account: 1n,
        token: client.net.usdc.contract,
        amount: 1_000_000n * ONE,
        transfer: crypto.getRandomValues(new Uint8Array(32)),
      }),
  },
  {
    title: "Forged bridge transfer",
    attack: "Somebody submits a made-up CCTP message to mint USDC into an account.",
    setup: "376 random bytes instead of a burn on another chain.",
    expected: "BadCctpMessage",
    meaning: "The message is not signed by Circle's attesters, so no USDC is minted.",
    run: ({ client }) =>
      client.dryRun("deposit_cctp", {
        message: crypto.getRandomValues(new Uint8Array(376)),
        attestation: new Uint8Array(65),
      }),
  },
  {
    title: "Worthless token",
    attack: "Somebody deposits another token and hopes it counts as dollars.",
    setup: "The token is the Fixwell contract's own address, which is neither USDC nor EURC.",
    expected: "UnsupportedToken",
    meaning: "Only the USDC and EURC set when the contract was deployed are accepted.",
    run: ({ client }) =>
      client.dryRun("deposit", {
        from: client.net.usdc.issuer,
        token: client.net.contract,
        to: depositAddress(client.net.contract, 1n),
        amount: ONE,
      }),
  },
  {
    title: "Changed amount",
    attack: "A relayer takes a signed withdrawal of 1 USDC and raises it to 2 USDC.",
    setup: "Signed with your real ML-DSA key, then changed.",
    expected: BAD_SIGNATURE,
    meaning:
      "The signature covers the exact amount. Change one digit and it no longer matches, so the post-quantum check fails.",
    needsAccount: true,
    run: (t) => {
      const proof = t.client.signProof(own(t).key, "withdraw", withdrawal(t, ONE), own(t).nonce);
      return t.client.dryRun("withdraw", { ...withdrawal(t, 2n * ONE), proof });
    },
  },
  {
    title: "Signature out of turn",
    attack:
      "Every signature counts once, in order. Somebody sends one out of turn, as a replay does.",
    setup: "Signed with your real ML-DSA key, but numbered for a later turn.",
    expected: BAD_SIGNATURE,
    meaning:
      "Each signature carries its turn number. One numbered for a later turn fails the post-quantum check, so old or future signatures cannot be replayed.",
    needsAccount: true,
    run: (t) => {
      const args = withdrawal(t, ONE);
      const proof = t.client.signProof(own(t).key, "withdraw", args, own(t).nonce + 1n);
      return t.client.dryRun("withdraw", { ...args, proof });
    },
  },
  {
    title: "The honest case",
    attack: "You withdraw 1 USDC with your own key. This one has to work.",
    setup: "Same call as the two attacks above, unchanged and correctly numbered.",
    expected: undefined,
    meaning: "Your own key, the right amount and the right turn: the contract accepts it.",
    needsAccount: true,
    run: (t) => {
      const args = withdrawal(t, ONE);
      const proof = t.client.signProof(own(t).key, "withdraw", args, own(t).nonce);
      return t.client.dryRun("withdraw", { ...args, proof });
    },
  },
];

export async function attempt(scenario: Scenario, target: Target): Promise<Outcome> {
  try {
    await scenario.run(target);
    return { kind: "accepted" };
  } catch (e) {
    const message = errorText(e);
    const code =
      e instanceof ContractError ? (e.code ?? /Error\(([^)]+)\)/.exec(message)?.[1]) : undefined;
    return code ? { kind: "refused", code } : { kind: "failed", message };
  }
}
