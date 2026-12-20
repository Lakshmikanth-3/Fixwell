import { useEffect } from "react";

import { ForwardTable } from "./ForwardTable.tsx";
import { Funds } from "./Funds.tsx";
import { OpenForward } from "./OpenForward.tsx";
import { type Holder, useApp } from "./state.ts";
import { ownForwards } from "./steps.ts";
import { Empty, PageTitle } from "./ui.tsx";

export function Trades({ holder, at }: { holder: Holder; at: string | undefined }) {
  const { market } = useApp();
  const { finished } = ownForwards(market, holder.id);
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
          <h2>History</h2>
          <ForwardTable forwards={finished} />
        </section>
      )}
    </>
  );
}

export function OpenTrades({ holder }: { holder: Holder }) {
  const { market } = useApp();
  const { open } = ownForwards(market, holder.id);
  if (open.length === 0) {
    return (
      <Empty title="No open trades">
        <a href="#/offers">Make or accept an offer</a> to lock a rate.
      </Empty>
    );
  }
  return open.map((e) => <OpenForward key={e.id} {...e} holder={holder} />);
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
