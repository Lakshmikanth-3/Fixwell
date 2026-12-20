import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";

import type { Account, Balance, Config, Forward, PqKey, Price } from "@fixwell/client";
import { client, pqKeyFor, type Session } from "./session.ts";

export interface Market {
  config: Config;
  /** Undefined while the price guard refuses to quote. */
  price: Price | undefined;
  priceError: string | undefined;
  forwards: { id: bigint; forward: Forward }[];
}

export interface Holder {
  session: Session;
  id: bigint;
  account: Account;
  balance: Balance;
  /** Undefined if this browser does not have the account's ML-DSA key. */
  key: PqKey | undefined;
}

/** Runs a transaction, reporting progress and failure, then refreshes. */
export type Run = (
  doing: string,
  done: string,
  send: () => Promise<{ hash?: string }>,
) => Promise<boolean>;

export interface AppState {
  market: Market;
  holder: Holder | undefined;
  busy: boolean;
  run: Run;
}

export const AppContext = createContext<AppState | undefined>(undefined);

export function useApp(): AppState {
  const state = useContext(AppContext);
  if (!state) throw new Error("useApp outside of AppContext");
  return state;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

async function readMarket(known: Market | undefined): Promise<Market> {
  const [config, forwards, quoted] = await Promise.all([
    known?.config ?? client.config(),
    client.forwards(),
    client.price().then(
      (price) => ({ price, priceError: undefined }),
      (e: unknown) => ({ price: undefined, priceError: message(e) }),
    ),
  ]);
  return { config, forwards, ...quoted };
}

async function readHolder(session: Session): Promise<Holder | undefined> {
  const id = await client.accountOf(session.address);
  if (id === undefined || id === null) return undefined;
  const [account, balance] = await Promise.all([client.account(id), client.balance(id)]);
  return { session, id, account, balance, key: pqKeyFor(session.address) };
}

const REFRESH_MS = 10_000;

/** Reads the chain now, every ten seconds, and whenever `refresh` is called. */
export function useChain(session: Session | undefined) {
  const [market, setMarket] = useState<Market>();
  const [holder, setHolder] = useState<Holder>();
  /** The address `holder` was last read for, also when it has no account yet. */
  const [checked, setChecked] = useState<string>();
  const [error, setError] = useState<string>();
  const latest = useRef<Market>(undefined);
  const request = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++request.current;
    try {
      const [m, h] = await Promise.all([
        readMarket(latest.current),
        session ? readHolder(session) : undefined,
      ]);
      // A slower, older answer must not replace a newer one.
      if (mine !== request.current) return;
      latest.current = m;
      setMarket(m);
      setHolder(h);
      setChecked(session?.address);
      setError(undefined);
    } catch (e) {
      if (mine === request.current) setError(message(e));
    }
  }, [session]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [refresh]);

  const current = holder?.session.address === session?.address ? holder : undefined;
  return { market, holder: current, checked: checked === session?.address, error, refresh };
}

/** Contracts see the time of the last closed ledger, which is a few seconds old. */
const LEDGER_LAG = 7;
const ledgerNow = () => Math.floor(Date.now() / 1000) - LEDGER_LAG;

/** The time as contracts see it, in seconds since 1970, ticking. */
export function useNow(): number {
  const [now, setNow] = useState(ledgerNow);
  useEffect(() => {
    const timer = setInterval(() => setNow(ledgerNow()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
