import { useEffect, useState } from "react";

import { Side } from "@fixwell/client";
import { canNotify, notifying, useAlerts } from "./alerts.ts";

import { download, forwardsCsv } from "./csv.ts";
import { ForwardTable } from "./ForwardTable.tsx";
import { Funds } from "./Funds.tsx";
import { OpenForward } from "./OpenForward.tsx";
import { type Holder, useApp } from "./state.ts";
import { ownForwards } from "./steps.ts";
import { Empty, PageTitle } from "./ui.tsx";

export function Trades({ holder, at }: { holder: Holder; at: string | undefined }) {
  const { market } = useApp();
  const { open, finished } = ownForwards(market, holder.id);
  const exportCsv = () =>
    download(
      `fixwell-account-${holder.id}.csv`,
      forwardsCsv(
        [...open, ...finished],
        (id) => `${location.origin}${location.pathname}#/proof/${id}`,
      ),
    );
  // "#/trades/withdraw" goes straight to that form.
  const tab = at === "withdraw" ? at : "deposit";
  useEffect(() => {
    if (at) document.getElementById("funds")?.scrollIntoView();
  }, [at]);
  return (
    <>
      <PageTitle title="My trades">
        Margin, fixing and delivery for every forward you are part of.
      </PageTitle>
      <MissingKey holder={holder} />
      <section>
        <OpenTrades holder={holder} />
      </section>
      <Funds key={tab} holder={holder} start={tab} />
      {finished.length > 0 && (
        <section className="box">
          <header className="row">
            <h2>History</h2>
            <button type="button" className="plain" onClick={exportCsv}>
              Download CSV
            </button>
          </header>
          <ForwardTable forwards={finished} />
        </section>
      )}
    </>
  );
}

export function OpenTrades({ holder }: { holder: Holder }) {
  const { market } = useApp();
  const { open } = ownForwards(market, holder.id);
  const [, setAllowed] = useState(notifying());
  useAlerts(
    open.map((e) => ({
      id: e.id,
      forward: e.forward,
      delivered: (e.side === Side.Buyer ? e.forward.buyer : e.forward.seller).delivered,
    })),
  );
  if (open.length === 0) {
    return (
      <Empty title="No open trades">
        <a href="#/offers">Make or accept an offer</a> to lock a rate.
      </Empty>
    );
  }
  return (
    <>
      {canNotify() && !notifying() && Notification.permission !== "denied" && (
        <p className="hint">
          <button
            type="button"
            className="plain"
            onClick={() =>
              void Notification.requestPermission().then((p) => setAllowed(p === "granted"))
            }
          >
            Notify me
          </button>{" "}
          when a fixing comes, a rate is fixed or a margin call arrives, while this tab is open.
        </p>
      )}
      {open.map((e) => (
        <OpenForward key={e.id} {...e} holder={holder} />
      ))}
    </>
  );
}

export function MissingKey({ holder }: { holder: Holder }) {
  if (holder.key) return null;
  return (
    <p className="warning">
      This browser does not have the ML-DSA key of account {holder.id.toString()}. You can look, but
      not trade or withdraw.
    </p>
  );
}
