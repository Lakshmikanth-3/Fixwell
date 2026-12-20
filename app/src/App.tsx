import { useCallback, useEffect, useMemo, useState } from "react";

import { Dashboard } from "./Dashboard.tsx";
import { Landing } from "./Landing.tsx";
import { Offers } from "./Offers.tsx";
import { Proof } from "./Proof.tsx";
import {
  client,
  connectWallet,
  createDemoCompanies,
  loadSessions,
  net,
  onWalletDisconnect,
  register,
  saveSessions,
  type Session,
} from "./session.ts";
import { AppContext, type Run, useChain } from "./state.ts";
import { rate, TxLink } from "./ui.tsx";
import { Welcome } from "./Welcome.tsx";

type Notice = { tone: "busy" | "good" | "bad"; text: string; hash?: string | undefined };

function useHash(): string {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    addEventListener("hashchange", update);
    return () => removeEventListener("hashchange", update);
  }, []);
  return hash.replace(/^#\/?/, "");
}

export function App() {
  const route = useHash();
  const [sessions, setSessions] = useState<Session[]>(loadSessions);
  const [active, setActive] = useState(0);
  const session = sessions[active];
  const { market, holder, checked, error, refresh } = useChain(session);
  const [notice, setNotice] = useState<Notice>();
  const busy = notice?.tone === "busy";

  const update = useCallback((next: Session[], select: number) => {
    saveSessions(next);
    setSessions(next);
    setActive(select);
  }, []);

  useEffect(
    () =>
      onWalletDisconnect(() =>
        update(
          loadSessions().filter((s) => s.secret),
          0,
        ),
      ),
    [update],
  );

  const run: Run = useCallback(
    async (label, send) => {
      setNotice({ tone: "busy", text: label });
      try {
        const { hash } = await send();
        await refresh();
        setNotice({ tone: "good", text: `${label}: done`, hash });
        return true;
      } catch (e) {
        setNotice({ tone: "bad", text: e instanceof Error ? e.message : String(e) });
        return false;
      }
    },
    [refresh],
  );

  const startDemo = () =>
    run("Setting up two demo companies", async () => {
      const created = await createDemoCompanies((text) => setNotice({ tone: "busy", text }));
      const wallets = sessions.filter((s) => !s.secret);
      update([...created, ...wallets], 0);
      location.hash = "#/";
      return {};
    });

  const connect = () =>
    run("Connecting a wallet", async () => {
      const wallet = await connectWallet();
      const others = sessions.filter((s) => s.address !== wallet.address && s.secret);
      update([...others, wallet], others.length);
      location.hash = "#/";
      return {};
    });

  const state = useMemo(
    () => (market ? { market, holder, busy, run } : undefined),
    [market, holder, busy, run],
  );

  const [page, param] = route.split("/");
  // "#preview" is an anchor on the landing page.
  const landing = page === "about" || page === "preview" || (page === "" && !session);
  return (
    <>
      <header>
        <a className="brand" href="#/">
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <rect width="32" height="32" rx="8" fill="#121f57" />
            <path d="M6 21h20" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
            <path d="M16 7v9" stroke="#fff" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx="16" cy="21" r="4.5" fill="#ffc83d" />
          </svg>
          Fixwell
        </a>
        <nav>
          <a href="#/about" aria-current={landing ? "page" : undefined}>
            How it works
          </a>
          {session && (
            <a href="#/" aria-current={page === "" ? "page" : undefined}>
              Treasury
            </a>
          )}
          <a href="#/offers" aria-current={page === "offers" ? "page" : undefined}>
            Offers
          </a>
        </nav>
        {market?.price && !landing && (
          <span className="ticker" title="Median of the price guard's sources">
            EUR/USD <strong>{rate(market.price.rate)}</strong>
          </span>
        )}
        <div className="who">
          {sessions.length > 0 && (
            <select
              aria-label="Signed in as"
              value={active}
              disabled={busy}
              onChange={(e) => setActive(Number(e.target.value))}
            >
              {sessions.map((s, i) => (
                <option key={s.address} value={i}>
                  {s.label} {s.address.slice(0, 5)}…{s.address.slice(-4)}
                </option>
              ))}
            </select>
          )}
          <button type="button" className="plain" onClick={() => void connect()} disabled={busy}>
            Connect wallet
          </button>
        </div>
      </header>

      {notice && (
        <div className={`notice ${notice.tone}`} role="status">
          <span>{notice.text}</span>
          {notice.hash && <TxLink hash={notice.hash}>View transaction</TxLink>}
          {!busy && (
            <button type="button" className="plain" onClick={() => setNotice(undefined)}>
              Dismiss
            </button>
          )}
        </div>
      )}

      <main>
        {landing && (
          <Landing
            market={market}
            signedIn={session !== undefined}
            busy={busy}
            onDemo={() => void startDemo()}
          />
        )}
        {!landing && !state && !error && <p className="empty">Reading the contract…</p>}
        {error && (
          <p className="empty">
            The testnet RPC did not answer: {error}{" "}
            <button type="button" onClick={() => void refresh()}>
              Try again
            </button>
          </p>
        )}
        {state && !landing && (
          <AppContext.Provider value={state}>
            {page === "proof" && param ? (
              <Proof id={BigInt(/^\d+$/.test(param) ? param : "0")} key={param} />
            ) : page === "offers" ? (
              <Offers />
            ) : holder ? (
              <Dashboard key={holder.id} holder={holder} />
            ) : session ? (
              <Welcome
                session={session}
                checked={checked}
                busy={busy}
                onRegister={(s) =>
                  void run("Opening your account", async () => {
                    await register(s);
                    return {};
                  })
                }
              />
            ) : null}
          </AppContext.Provider>
        )}
      </main>

      <footer>
        Stellar testnet. Contract{" "}
        <a
          href={`${net.explorerUrl}/contract/${client.net.contract}`}
          target="_blank"
          rel="noreferrer"
        >
          <code>{client.net.contract.slice(0, 8)}…</code>
        </a>
        . Unaudited hackathon software. The EURC here is a test token, not Circle's.
      </footer>
    </>
  );
}
