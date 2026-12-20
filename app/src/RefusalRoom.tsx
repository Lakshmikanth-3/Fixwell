import { useState } from "react";

import { attempt, type Outcome, type Scenario, SCENARIOS } from "./refusals.ts";
import { client } from "./session.ts";
import { useApp } from "./state.ts";
import { PageTitle } from "./ui.tsx";

type Result = Outcome | { kind: "running" };

export function RefusalRoom() {
  const { market, holder } = useApp();
  const [results, setResults] = useState<Record<string, Result>>({});
  const own = holder?.key && {
    id: holder.id,
    nonce: holder.account.nonce,
    owner: holder.session.address,
    key: holder.key,
  };
  const ready = (s: Scenario) => own !== undefined || !s.needsAccount;
  const running = Object.values(results).some((r) => r.kind === "running");

  const run = async (s: Scenario) => {
    setResults((r) => ({ ...r, [s.title]: { kind: "running" } }));
    const outcome = await attempt(s, { client, forwards: market.forwards, own });
    setResults((r) => ({ ...r, [s.title]: outcome }));
  };
  const runAll = () => Promise.all(SCENARIOS.filter(ready).map(run));

  return (
    <>
      <PageTitle
        title="Refusal room"
        action={
          <button type="button" disabled={running} onClick={() => void runAll()}>
            Run all
          </button>
        }
      >
        Eight ways to cheat, each run against the deployed contract, and one honest call. The
        answers come from the network. Nothing is sent and nothing changes on chain.
      </PageTitle>
      <div className="columns even">
        {SCENARIOS.map((s) => {
          const result = results[s.title];
          return (
            <section key={s.title} className="box refusal">
              <header>
                <h2>{s.title}</h2>
                <button
                  type="button"
                  className="plain"
                  disabled={running || !ready(s)}
                  onClick={() => void run(s)}
                >
                  Run
                </button>
              </header>
              <p>{s.attack}</p>
              <p className="hint">
                <strong>Setup.</strong> {s.setup}
              </p>
              {!ready(s) && (
                <p className="hint">This one needs an account. Try the demo companies first.</p>
              )}
              {result && <Verdict expected={s.expected} meaning={s.meaning} result={result} />}
            </section>
          );
        })}
      </div>
    </>
  );
}

function Verdict({
  expected,
  meaning,
  result,
}: {
  expected: string | undefined;
  meaning: string;
  result: Result;
}) {
  if (result.kind === "running") return <p className="verdict">Asking the contract…</p>;
  if (result.kind === "failed") {
    return <p className="verdict unexpected">Could not run: {result.message}</p>;
  }
  const code = result.kind === "refused" ? result.code : undefined;
  const matches = code === expected;
  return (
    <p className={matches ? "verdict expected" : "verdict unexpected"}>
      <strong>{code === undefined ? "Accepted" : "Refused"}</strong> {code && <code>{code}</code>}
      {matches ? (
        <span className="meaning">{meaning}</span>
      ) : (
        ` Expected: ${expected ?? "accepted"}.`
      )}
    </p>
  );
}
