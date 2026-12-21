import { useCallback, useEffect, useMemo, useState } from "react";

import { Dashboard } from "./Dashboard.tsx";
import { explain } from "./errors.ts";
import { Landing } from "./Landing.tsx";
import { Offers } from "./Offers.tsx";
import { Proof } from "./Proof.tsx";
import { ProofIndex } from "./ProofIndex.tsx";
import { RefusalRoom } from "./RefusalRoom.tsx";
import { Safety } from "./Safety.tsx";
import {
  client,
  connectWallet,
  createDemoCompanies,
  forgetDemoCompanies,
  loadSessions,
  net,
  onWalletDisconnect,
  register,
  saveSessions,
  type Session,
} from "./session.ts";
import { AppContext, type Run, useChain } from "./state.ts";
import { Trades } from "./Trades.tsx";
import { rate, Segmented, TxLink } from "./ui.tsx";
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

/** Remembers through a reload which account is signed in. */
const ACTIVE = "fixwell.active";

const SIGNED_IN = [
  ["", "Dashboard"],
  ["offers", "Offers"],
  ["trades", "My trades"],
] as const;

export function App() {
  const route = useHash();
  const [sessions, setSessions] = useState<Session[]>(loadSessions);
  const [active, setActive] = useState(() => Number(sessionStorage.getItem(ACTIVE) ?? 0));
  const session = sessions[active] ?? sessions[0];
  useEffect(() => sessionStorage.setItem(ACTIVE, String(active)), [active]);
  const { market, holder, checked, error, refresh } = useChain(session);
  const [notice, setNotice] = useState<Notice>();
  const busy = notice?.tone === "busy";

  // Good news does not have to be dismissed; it would cover the page.
  useEffect(() => {
    if (notice?.tone !== "good") return;
    const timer = setTimeout(() => setNotice(undefined), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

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
    async (doing, done, send) => {
      setNotice({ tone: "busy", text: doing });
      try {
        const { hash } = await send();
        await refresh();
        setNotice({ tone: "good", text: done, hash });
        return true;
      } catch (e) {
        setNotice({ tone: "bad", text: explain(e) });
        return false;
      }
    },
    [refresh],
  );

  const startDemo = () =>
    run("Setting up two demo companies", "Your two demo companies are ready", async () => {
      const created = await createDemoCompanies((text) => setNotice({ tone: "busy", text }));
      const wallets = sessions.filter((s) => !s.secret);
      update([...created, ...wallets], 0);
      location.hash = "#/";
      return {};
    });

  const connect = () =>
    run("Connecting a wallet", "Wallet connected", async () => {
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
  const landing =
    page === "about" ||
    page === "preview" ||
    (!session && !["offers", "refusals", "safety", "proof"].includes(page ?? ""));

  // An error belongs to the page it happened on.
  useEffect(() => setNotice((n) => (n?.tone === "bad" ? undefined : n)), [page]);

  // A new page starts at its top, unless the link names a place on it.
  useEffect(() => {
    if (page !== "preview" && !(page === "trades" && param))
      scrollTo({ top: 0, behavior: "instant" });
  }, [page, param]);

  const pages = [
    ...(session ? SIGNED_IN : []),
    ["refusals", "Refusal room"],
    ["safety", "Safety"],
    ["proof", "Proof"],
    ["about", "How it works"],
  ] as const;
  return (
    <>
      <header>
        {session && (
          <div className="strip">
            <span className="label">I am the</span>
            <Segmented
              label="Signed in as"
              value={active}
              disabled={busy}
              options={sessions.map((s, i) => ({ value: i, text: s.label }))}
              onChange={setActive}
            />
            <span className="ticker" title="Median of the price guard's sources">
              EUR/USD{" "}
              <strong>{market?.price ? rate(market.price.rate) : market ? "no price" : "…"}</strong>
            </span>
            {sessions.some((s) => s.secret) && (
              <button
                type="button"
                className="plain reset"
                disabled={busy}
                onClick={() => {
                  if (!confirm("Forget the two demo companies in this browser and start again?"))
                    return;
                  setSessions(forgetDemoCompanies());
                  setActive(0);
                  location.hash = "#/about";
                }}
              >
                Reset demo
              </button>
            )}
          </div>
        )}
        <div className="bar">
          <a className="brand" href="#/">
            <img src="/logo.webp" alt="" width={58} height={34} />
            Fixwell
          </a>
          <nav aria-label="Pages">
            {pages.map(([name, text]) => (
              <a
                key={name}
                href={`#/${name}`}
                aria-current={(landing ? "about" : page) === name ? "page" : undefined}
              >
                {text}
              </a>
            ))}
          </nav>
          <span className="network">Testnet</span>
          {session ? (
            <a
              className="who"
              href={`${net.explorerUrl}/account/${session.address}`}
              target="_blank"
              rel="noreferrer"
              title={`Connected: ${session.address}`}
            >
              <span className="dot" aria-hidden="true" />
              <span>{session.secret ? `${session.label} (demo)` : "Connected"}</span>
              <code>
                {session.address.slice(0, 4)}…{session.address.slice(-4)}
              </code>
            </a>
          ) : (
            <button type="button" className="plain" onClick={() => void connect()} disabled={busy}>
              Connect wallet
            </button>
          )}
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
            ) : page === "proof" ? (
              <ProofIndex />
            ) : page === "safety" ? (
              <Safety />
            ) : page === "refusals" ? (
              <RefusalRoom key={session?.address} />
            ) : page === "offers" ? (
              <Offers />
            ) : holder && page === "trades" ? (
              <Trades key={holder.id} holder={holder} at={param} />
            ) : holder ? (
              <Dashboard key={holder.id} holder={holder} />
            ) : session ? (
              <Welcome
                session={session}
                checked={checked}
                busy={busy}
                onRegister={(s) =>
                  void run("Opening your account", "Your account is open", async () => {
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
