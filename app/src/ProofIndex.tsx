import { useEffect, useState } from "react";

import { type Balance, isFinished, Status } from "@fixwell/client";
import { ForwardTable } from "./ForwardTable.tsx";
import { PriceGuard } from "./PriceGuard.tsx";
import { client, net } from "./session.ts";
import { useApp } from "./state.ts";
import { amount, PageTitle, Stat } from "./ui.tsx";
import { errorText } from "./errors.ts";

const CONTRACTS = [
  { name: "Fixwell", what: "Forwards, margin and settlement", id: net.contract },
  { name: "USDC", what: "Circle's testnet USDC", id: net.usdc.contract },
  { name: "EURC", what: "Our own test token, not Circle's", id: net.eurc.contract },
];

/** What the contract holds and everything it has done. */
export function ProofIndex() {
  const { forwards } = useApp().market;
  const open = forwards.filter((f) => !isFinished(f.forward));
  const settled = forwards.filter((f) => f.forward.status === Status.Settled);
  return (
    <>
      <PageTitle title="Proof">
        Everything here is read from Stellar testnet in your browser: the contracts, every forward,
        and whether the contract holds what it owes.
      </PageTitle>
      <section className="box">
        <h2>Contracts</h2>
        <ul className="contracts">
          {CONTRACTS.map((c) => (
            <li key={c.id}>
              <strong>{c.name}</strong>
              <span>{c.what}</span>
              <a href={`${net.explorerUrl}/contract/${c.id}`} target="_blank" rel="noreferrer">
                <code>{c.id}</code>
              </a>
            </li>
          ))}
        </ul>
      </section>
      <section className="box">
        <h2>Totals</h2>
        <div className="stats">
          <Stat label="Forwards" note={`${open.length} open`}>
            {forwards.length}
          </Stat>
          <Stat label="Settled" note="both sides delivered">
            {settled.length}
          </Stat>
          <Stat label="Euros delivered" note="EURC, test money">
            {amount(settled.reduce((sum, f) => sum + f.forward.terms.notional, 0n))}
          </Stat>
          <Holdings />
        </div>
      </section>
      <PriceGuard />
      <section className="box">
        <h2>All forwards</h2>
        <ForwardTable forwards={forwards.toReversed()} />
      </section>
    </>
  );
}

/** The tokens the contract really has against what it owes its accounts. */
function Holdings() {
  const { market } = useApp();
  const [read, setRead] = useState<{ owed: Balance; held: Balance }>();
  const [error, setError] = useState<string>();
  // Every refresh of the market brings a new object, so this follows it.
  useEffect(() => {
    let current = true;
    Promise.all([
      client.owed(),
      client.tokenBalance(net.usdc.contract, net.contract),
      client.tokenBalance(net.eurc.contract, net.contract),
    ]).then(
      ([owed, usdc, eurc]) => {
        if (!current) return;
        setRead({ owed, held: { usdc, eurc } });
        setError(undefined);
      },
      (e: unknown) => current && setError(errorText(e)),
    );
    return () => {
      current = false;
    };
  }, [market]);
  return (["usdc", "eurc"] as const).map((c) => {
    const note = read
      ? `owes ${amount(read.owed[c])}, ${read.held[c] >= read.owed[c] ? "covered" : "NOT COVERED"}`
      : (error ?? "reading…");
    return (
      <Stat key={c} label={`${c} held`} note={note}>
        {read ? amount(read.held[c]) : "–"}
      </Stat>
    );
  });
}
