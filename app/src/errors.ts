import { ContractError } from "@fixwell/client";

/** What a refusal means for the reader, and what to do about it. */
const EXPLAINED: Record<string, string> = {
  AlreadyRegistered: "This wallet already has an account.",
  AlreadyDelivered: "You have already delivered for this forward.",
  AssetFrozen: "The issuer has frozen one of the currencies, so no new forwards are possible.",
  BadAmount: "The amount has to be more than zero.",
  BadTerms:
    "The contract does not allow these terms. The amount has to be at least 1 EURC, and the fixing time within the next 180 days.",
  ExceedsUnattributed: "The contract has not received that transfer.",
  FixingMismatch: "The fixing has changed since you signed. Reload and deliver again.",
  InsufficientBalance: "Your free balance in Fixwell does not cover this. Deposit more first.",
  NotEnoughFeeds: "Too few price feeds agree right now. Try again in a few minutes.",
  NotEnoughProviders: "Too few price feeds agree right now. Try again in a few minutes.",
  NotLiquidatable: "The margin is still high enough, so this forward cannot be liquidated.",
  NotParty: "This offer is reserved for another account, or it is your own.",
  OfferExpired: "This offer has ended.",
  TermsChanged: "The offer is not the one you signed. Reload and look again.",
  TooEarly: "It is too early for this. Wait a moment and try again.",
  TooLate: "The time for this has passed.",
  WrongPqKey: "The ML-DSA key in this browser is not the one of this account.",
  WrongStatus: "Somebody was faster, and the forward has moved on. The page shows its new state.",
};

export function explain(error: unknown): string {
  if (error instanceof ContractError && error.code) return EXPLAINED[error.code] ?? error.message;
  return errorText(error);
}

/** The text of anything thrown: an Error, a plain object from a library, or a value. */
export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === "object") {
    // Some libraries throw plain objects; show their message, not "[object Object]".
    const { message, error: inner, detail } = error as Record<string, unknown>;
    for (const text of [message, inner, detail]) if (typeof text === "string" && text) return text;
    try {
      return JSON.stringify(error).slice(0, 200);
    } catch {
      return "Something went wrong. Try again.";
    }
  }
  return String(error);
}
