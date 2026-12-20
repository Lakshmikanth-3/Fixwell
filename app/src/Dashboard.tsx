import { Status } from "@fixwell/client";
import { type Holder, useApp } from "./state.ts";
import { StepRail } from "./StepRail.tsx";
import { ownForwards } from "./steps.ts";
import { MissingKey, OpenTrades } from "./Trades.tsx";
import { amount, PageTitle, Stat } from "./ui.tsx";

const INTRO: Record<string, string> = {
  Importer: "You owe euros later and hold dollars. Lock what they will cost you.",
  Exporter: "You will be paid in euros and want dollars. Lock what they will be worth.",
};

export function Dashboard({ holder }: { holder: Holder }) {
  const { market } = useApp();
  const { label } = holder.session;
  const { open, finished } = ownForwards(market, holder.id);
  const locked = open.filter((e) => e.forward.status !== Status.Offered);
  return (
    <>
      <PageTitle title={label in INTRO ? `${label} dashboard` : "Your dashboard"}>
        {INTRO[label] ?? "Lock a rate today and swap both currencies on a future date."} Your
        progress is read from the chain.
      </PageTitle>
      <MissingKey holder={holder} />
      {!market.price && (
        <p className="warning">
          The price guard gives no price right now, so nothing can be fixed or liquidated.{" "}
          {market.priceError}
        </p>
      )}
      <section className="box">
        <h2>Your steps</h2>
        <div className="stats">
          <Stat label="Free USDC" note="in Fixwell">
            {amount(holder.balance.usdc)}
          </Stat>
          <Stat label="Free EURC" note="in Fixwell">
            {amount(holder.balance.eurc)}
          </Stat>
          <Stat label="Locked forwards" note={`${open.length} open, ${finished.length} finished`}>
            {locked.length}
          </Stat>
          <Stat label="Network" note={`Account ${holder.id}`}>
            Stellar testnet
          </Stat>
        </div>
        <StepRail holder={holder} />
      </section>
      <section>
        <h2>Your open trades</h2>
        <OpenTrades holder={holder} />
      </section>
    </>
  );
}
