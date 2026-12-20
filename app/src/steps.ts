import { type Forward, isFinished, type Side, sideOf, Status } from "@fixwell/client";
import type { Holder, Market } from "./state.ts";

export type Entry = { id: bigint; forward: Forward; side: Side };

/** The account's forwards: open ones by fixing time, finished ones newest first. */
export function ownForwards(market: Market, account: bigint): { open: Entry[]; finished: Entry[] } {
  const mine = market.forwards
    .map(({ id, forward }) => ({ id, forward, side: sideOf(forward, account) }))
    .filter((e): e is Entry => e.side !== undefined);
  return {
    open: mine
      .filter((e) => !isFinished(e.forward))
      .sort((a, b) => Number(a.forward.terms.fixing_time - b.forward.terms.fixing_time)),
    finished: mine.filter((e) => isFinished(e.forward)).reverse(),
  };
}

/** The steps of a trade, in order. */
export const STEPS = ["deposit", "agree", "margin", "fix", "deliver", "withdraw"] as const;
export type Step = (typeof STEPS)[number];

/**
 * Where the account is, read from the chain. `about` is the forward it concerns:
 * the open one that is fixed first, and locked ones before offers.
 */
export function currentStep(
  market: Market,
  holder: Holder,
  now: number,
): { step: Step; about: Entry | undefined } {
  const { open, finished } = ownForwards(market, holder.id);
  const about = open.find((e) => e.forward.status !== Status.Offered) ?? open[0];
  if (!about) {
    const { usdc, eurc } = holder.balance;
    const traded = finished.some((e) => e.forward.status !== Status.Cancelled);
    const step = usdc === 0n && eurc === 0n ? "deposit" : traded ? "withdraw" : "agree";
    return { step, about };
  }
  const { status, terms } = about.forward;
  if (status === Status.Offered) return { step: "agree", about };
  const windowEnd = Number(terms.fixing_time + market.config.fix_window);
  if (status === Status.Fixed || now > windowEnd) return { step: "deliver", about };
  return { step: now >= Number(terms.fixing_time) ? "fix" : "margin", about };
}
