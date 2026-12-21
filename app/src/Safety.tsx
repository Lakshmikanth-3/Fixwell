import { PageTitle } from "./ui.tsx";

const REPO = "https://github.com/Lakshmikanth-3/Fixwell/blob/main/contracts/fixwell/src";

type Test = [file: string, line: number, name: string];

/** Each promise the contract makes, and the tests that hold it to it. */
const RULES: { rule: string; why: string; tests: Test[] }[] = [
  {
    rule: "Nobody can change the rules",
    why: "There is no admin key and no upgrade path. The price feeds, margins and penalties are fixed when the contract is deployed.",
    tests: [["test/funds.rs", 175, "deployment_checks_the_assets_and_the_parameters"]],
  },
  {
    rule: "Both currencies move, or neither does",
    why: "The second delivery swaps USDC and EURC in one transaction and returns both margins.",
    tests: [
      ["test/lifecycle.rs", 7, "both_sides_deliver_and_currencies_are_exchanged"],
      ["test/close_out.rs", 41, "when_nobody_delivers_the_difference_is_paid_in_cash"],
    ],
  },
  {
    rule: "Nobody chooses the price",
    why: "The fixing is the median of independent feeds as of the fixing time. Old, missing and outlying feeds are dropped, and one operator alone is never enough.",
    tests: [
      ["test/guard.rs", 5, "rate_is_the_median_of_the_feeds"],
      ["test/guard.rs", 27, "a_stale_feed_is_dropped"],
      ["test/guard.rs", 39, "a_deviating_feed_is_dropped_and_the_median_recomputed"],
      ["test/guard.rs", 57, "one_provider_is_not_enough_however_many_feeds_it_has"],
      ["test/guard.rs", 92, "the_fixing_ignores_everything_after_the_fixing_time"],
      ["test/guard.rs", 108, "a_fixing_can_only_be_recorded_once_and_inside_its_window"],
    ],
  },
  {
    rule: "A stolen wallet key is not enough",
    why: "Deliveries and withdrawals also need the account's ML-DSA signature, a post-quantum key that never leaves the user's browser.",
    tests: [
      ["test/lifecycle.rs", 67, "delivery_with_a_strangers_key_is_refused"],
      ["test/lifecycle.rs", 80, "delivery_claiming_the_right_key_needs_its_signature"],
      ["test/funds.rs", 78, "withdrawal_needs_both_signatures_and_free_balance"],
    ],
  },
  {
    rule: "A signature counts once, for one thing",
    why: "Each signature covers the forward, the amount and a turn number, so it cannot be replayed or moved to another trade.",
    tests: [
      ["test/lifecycle.rs", 90, "a_signature_for_one_forward_does_not_deliver_another"],
      ["test/lifecycle.rs", 122, "used_signatures_cannot_be_replayed"],
      ["test/lifecycle.rs", 110, "delivery_must_name_the_recorded_fixing"],
    ],
  },
  {
    rule: "A side that walks away pays for it",
    why: "Margin calls come when the rate moves; an unanswered call is liquidated. A missed delivery pays the rate difference and a penalty from its margin.",
    tests: [
      ["test/margin.rs", 15, "a_losing_buyer_is_called_and_can_cure"],
      ["test/margin.rs", 66, "an_unanswered_call_leads_to_liquidation"],
      ["test/close_out.rs", 14, "the_defaulter_pays_the_rate_difference_and_a_penalty"],
      ["test/close_out.rs", 28, "a_defaulter_does_not_profit_from_a_favourable_rate"],
    ],
  },
  {
    rule: "The contract always holds what it owes",
    why: "Random sequences of deposits, trades, price moves and defaults are run, and after every step the tokens held equal the balances owed.",
    tests: [
      ["test/invariants.rs", 160, "the_contract_always_holds_exactly_what_it_owes"],
      ["test/invariants.rs", 181, "gains_and_losses_cancel_out"],
      ["test/funds.rs", 49, "a_plain_transfer_is_credited_once_and_never_beyond_what_arrived"],
    ],
  },
];

export function Safety() {
  return (
    <>
      <PageTitle title="Why it is safe">
        The promises the contract makes, each with the tests that check it. 51 contract tests run on
        every push. The <a href="#/refusals">Refusal room</a> tries several of them against the live
        contract, and the <a href="#/proof">Proof</a> page shows what it holds against what it owes.
      </PageTitle>
      <ol className="safety">
        {RULES.map(({ rule, why, tests }) => (
          <li key={rule} className="box">
            <h2>{rule}</h2>
            <p>{why}</p>
            <ul>
              {tests.map(([file, line, name]) => (
                <li key={name}>
                  <a href={`${REPO}/${file}#L${line}`} target="_blank" rel="noreferrer">
                    <code>{name.replaceAll("_", " ")}</code>
                  </a>
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ol>
      <p className="hint">
        Unaudited hackathon code on testnet. Tests show what was checked, not that nothing was
        missed.
      </p>
    </>
  );
}
