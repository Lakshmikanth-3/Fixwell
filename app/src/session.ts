/** Who is signed in, and the ML-DSA key that belongs to them. */
import { StellarWalletsKit } from "@creit.tech/stellar-wallets-kit/sdk";
import { defaultModules } from "@creit.tech/stellar-wallets-kit/modules/utils";
import { KitEventType, Networks as KitNetworks } from "@creit.tech/stellar-wallets-kit/types";
import { Keypair } from "@stellar/stellar-sdk";

import {
  createFundedAccount,
  FixwellClient,
  fromHex,
  keypairSigner,
  ONE,
  PqKey,
  TESTNET,
  toHex,
  type TxSigner,
} from "@fixwell/client";

export const net = TESTNET;
export const client = new FixwellClient(net);

export interface Session {
  label: string;
  address: string;
  /** Only for demo accounts, whose testnet secret lives in this browser. */
  secret?: string;
}

const SESSIONS = "fixwell.sessions";
const seedKey = (address: string) => `fixwell.ml-dsa.${net.contract}.${address}`;

export function loadSessions(): Session[] {
  return JSON.parse(localStorage.getItem(SESSIONS) ?? "[]") as Session[];
}

export function saveSessions(sessions: Session[]) {
  localStorage.setItem(SESSIONS, JSON.stringify(sessions));
}

/** The key stored in this browser for an address, if any. */
export function pqKeyFor(address: string): PqKey | undefined {
  const seed = localStorage.getItem(seedKey(address));
  return seed ? new PqKey(fromHex(seed)) : undefined;
}

export function storePqKey(address: string, key: PqKey) {
  localStorage.setItem(seedKey(address), toHex(key.seed));
}

export function signerFor(session: Session): TxSigner {
  if (session.secret) return keypairSigner(Keypair.fromSecret(session.secret), net.passphrase);
  return {
    publicKey: session.address,
    async signTransaction(xdr) {
      const { signedTxXdr } = await StellarWalletsKit.signTransaction(xdr, {
        networkPassphrase: net.passphrase,
        address: session.address,
      });
      return signedTxXdr;
    },
  };
}

StellarWalletsKit.init({ modules: defaultModules(), network: KitNetworks.TESTNET });

export async function connectWallet(): Promise<Session> {
  const { address } = await StellarWalletsKit.authModal();
  return { label: "Wallet", address };
}

export function onWalletDisconnect(callback: () => void) {
  return StellarWalletsKit.on(KitEventType.DISCONNECT, callback);
}

/**
 * Forgets the demo companies in this browser, with their keys. Their test money
 * stays on testnet; only this browser loses access to it.
 */
export function forgetDemoCompanies(): Session[] {
  const [demo, kept] = [
    loadSessions().filter((s) => s.secret),
    loadSessions().filter((s) => !s.secret),
  ];
  for (const s of demo) localStorage.removeItem(seedKey(s.address));
  saveSessions(kept);
  return kept;
}

/** Opens a Fixwell account with a new ML-DSA key. */
export async function register(session: Session): Promise<bigint> {
  const key = PqKey.random();
  // Store first: an account whose key was lost could never move its funds.
  storePqKey(session.address, key);
  return (await client.register(signerFor(session), key)).result;
}

/** Two funded companies, so that one person can play both sides of a trade. */
export async function createDemoCompanies(progress: (text: string) => void): Promise<Session[]> {
  progress("Funding two testnet companies");
  const labels = ["Importer", "Exporter"];
  const sessions = await Promise.all(
    labels.map(async (label): Promise<Session> => {
      const keypair = await createFundedAccount(net, { usdc: "500", eurc: "300" });
      return { label, address: keypair.publicKey(), secret: keypair.secret() };
    }),
  );
  saveSessions([...loadSessions().filter((s) => !s.secret), ...sessions]);
  for (const session of sessions) {
    progress(`Opening the ${session.label.toLowerCase()}'s account`);
    const account = await register(session);
    progress(`Depositing for the ${session.label.toLowerCase()}`);
    const signer = signerFor(session);
    await client.deposit(signer, net.usdc.contract, account, 500n * ONE);
    await client.deposit(signer, net.eurc.contract, account, 300n * ONE);
  }
  return sessions;
}
