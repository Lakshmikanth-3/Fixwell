import { Side, Status } from "@fixwell/client";
import { type Holder, useApp, useNow } from "./state.ts";
import { currentStep, type Entry, type Step, STEPS } from "./steps.ts";
import { Badge, eur, rate, relative, usd } from "./ui.tsx";

const TEXTS: Record<Step, { title: string; about: string; action: string; href: string }> = {
  deposit: {
    title: "Deposit funds",
    about: "USDC for the margin, and the currency you will deliver.",
    action: "Deposit",
    href: "#/trades/deposit",
  },
  agree: {
    title: "Agree a rate",
    about: "Accept an offer or publish your own. Both sides post margin in USDC.",
    action: "Go to offers",
    href: "#/offers",
  },
  margin: {
    title: "Watch your margin",
    about: "Top up if the market moves against you, or the forward can be liquidated.",
    action: "Open my trades",
    href: "#/trades",
  },
  fix: {
    title: "Record the fixing",
    about: "At the agreed time the contract takes the median of the price feeds.",
    action: "Go to fixing",
    href: "#/trades",
  },
  deliver: {
    title: "Deliver your currency",
    about: "You sign with your ML-DSA key. The second delivery swaps both currencies.",
    action: "Go to delivery",
    href: "#/trades",
  },
  withdraw: {
    title: "Withdraw",
    about: "Your currency and what is left of your margin are free. You can also trade again.",
    action: "Withdraw funds",
    href: "#/trades/withdraw",
  },
};

/** Steps that make sense again at any time. */
const REPEATABLE: Step[] = ["deposit", "agree"];

const STATES = {
  done: <Badge tone="good">Done</Badge>,
  current: <Badge tone="info">Current</Badge>,
  waiting: <Badge tone="quiet">Waiting</Badge>,
};

/** The numbered steps of a trade, with the account's own progress. */
export function StepRail({ holder }: { holder: Holder }) {
  const { market } = useApp();
  const now = useNow();
  const { step: current, about } = currentStep(market, holder, now);
  const at = STEPS.indexOf(current);
  return (
    <ol className="rail">
      {STEPS.map((step, i) => {
        const state = i < at ? "done" : i === at ? "current" : "waiting";
        const text = TEXTS[step];
        return (
          <li key={step} className={state} aria-current={i === at ? "step" : undefined}>
            <span className="number">{state === "done" ? "✓" : i + 1}</span>
            <div>
              <h3>
                {text.title} {STATES[state]}
              </h3>
              <p>{(i === at && about && situation(step, about, now)) || text.about}</p>
            </div>
            {(i === at || (i < at && REPEATABLE.includes(step))) && (
              <a className={i === at ? "button" : "button plain"} href={text.href}>
                {text.action}
              </a>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** What the current step means for the forward it is about. */
function situation(step: Step, { id, side, forward }: Entry, now: number): string | undefined {
  const { terms, status } = forward;
  switch (step) {
    case "agree":
      return status === Status.Offered && now < Number(terms.offer_expiry)
        ? `Your offer ${id} at ${rate(terms.rate)} is waiting for somebody to accept.`
        : `Nobody accepted your offer ${id} in time. Cancel it to free your margin.`;
    case "margin":
      return `Forward ${id} is locked at ${rate(terms.rate)}. Fixing ${relative(Number(terms.fixing_time), now)}.`;
    case "fix":
      return `The fixing time of forward ${id} has come. Anybody can record the rate.`;
    case "deliver": {
      if (now > Number(terms.deliver_by)) {
        return `The delivery deadline of forward ${id} has passed. It can be closed out.`;
      }
      const buys = side === Side.Buyer;
      if ((buys ? forward.buyer : forward.seller).delivered) {
        return `You have delivered for forward ${id}. The other side still has to.`;
      }
      const due = buys ? usd(forward.usdc_amount) : eur(terms.notional);
      return `Forward ${id} waits for your ${due}, due ${relative(Number(terms.deliver_by), now)}.`;
    }
    default:
      return undefined;
  }
}
