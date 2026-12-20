use super::*;
use crate::Error;

#[test]
fn rate_is_the_median_of_the_feeds() {
    let w = World::new();
    w.fx.set(&eur(), &107_400_000_000_000, &START);
    w.cross.set(&eurc_asset(), &106_900_000_000_000, &START);
    let p = w.fixwell.price();
    assert_eq!(p.rate, 10_700_000);
    for q in p.quotes.iter() {
        assert_eq!(q.status, QuoteStatus::Used);
    }
}

#[test]
fn a_cross_divides_by_the_quote_asset() {
    let w = World::new();
    // EURC 1.0593 USD with USDC at 0.99 USD is 1.07 USDC per EURC.
    w.cross.set(&eurc_asset(), &105_930_000_000_000, &START);
    w.cross.set(&usdc_asset(), &99_000_000_000_000, &START);
    let p = w.fixwell.price();
    assert_eq!(p.quotes.get(1).unwrap().rate, 10_700_000);
}

#[test]
fn a_stale_feed_is_dropped() {
    let w = World::new();
    w.advance_to(START + 2 * HOUR);
    let now = w.now();
    w.fx.set(&eur(), &(10_750_000 * ONE), &now);
    let p = w.fixwell.price();
    assert_eq!(status_of(&p, "refl_cex"), QuoteStatus::Stale);
    // Two feeds left: their mean.
    assert_eq!(p.rate, 10_725_000);
}

#[test]
fn a_deviating_feed_is_dropped_and_the_median_recomputed() {
    let w = World::new();
    w.fx.set(&eur(), &(12_000_000 * ONE), &START);
    let p = w.fixwell.price();
    assert_eq!(status_of(&p, "refl_fx"), QuoteStatus::Deviating);
    assert_eq!(p.rate, RATE);
}

#[test]
fn a_missing_feed_is_reported() {
    let w = World::new();
    w.fx.clear(&eur());
    let p = w.fixwell.price();
    assert_eq!(status_of(&p, "refl_fx"), QuoteStatus::Missing);
    assert_eq!(p.rate, RATE);
}

#[test]
fn one_provider_is_not_enough_however_many_feeds_it_has() {
    let w = World::new();
    // Chainlink is past its 26 hour limit. Both Reflector feeds are fresh.
    w.advance_to(START + 27 * HOUR);
    let now = w.now();
    w.fx.set(&eur(), &(RATE * ONE), &now);
    w.cross.set(&eurc_asset(), &(RATE * ONE), &now);
    w.cross.set(&usdc_asset(), &100_000_000_000_000, &now);
    assert_eq!(w.fixwell.try_price(), Err(Ok(Error::NotEnoughProviders)));
}

#[test]
fn two_feeds_that_disagree_give_no_price() {
    let w = World::new();
    w.cross.clear(&eurc_asset());
    w.fx.set(&eur(), &(11_500_000 * ONE), &START);
    assert_eq!(w.fixwell.try_price(), Err(Ok(Error::NotEnoughFeeds)));
}

#[test]
fn zero_and_negative_prices_are_ignored() {
    let w = World::new();
    w.advance_to(START + 10);
    w.fx.set(&eur(), &0, &w.now());
    // The SEP-40 reader falls back to the last valid print.
    let p = w.fixwell.price();
    assert_eq!(status_of(&p, "refl_fx"), QuoteStatus::Used);
    assert_eq!(p.quotes.get(0).unwrap().timestamp, START);

    // A broken Chainlink answer counts as missing, which leaves one provider.
    w.link.set(&-5, &w.now());
    assert_eq!(w.fixwell.try_price(), Err(Ok(Error::NotEnoughProviders)));
}

#[test]
fn the_fixing_ignores_everything_after_the_fixing_time() {
    let w = World::new();
    let (id, terms) = w.trade();
    w.advance_to(terms.fixing_time);
    w.set_rate(10_800_000);
    // The market moves after the fixing time but before anyone records it.
    w.advance_to(terms.fixing_time + 300);
    w.set_rate(11_900_000);
    w.advance_to(terms.fixing_time + 600);
    w.set_rate(12_100_000);
    let fixing = w.fixwell.fix(&id);
    assert_eq!(fixing.price.rate, 10_800_000);
    assert_eq!(fixing.recorded_at, terms.fixing_time + 600);
}

#[test]
fn a_fixing_can_only_be_recorded_once_and_inside_its_window() {
    let w = World::new();
    let (id, terms) = w.trade();
    w.advance_to(terms.fixing_time + FIX_DELAY - 1);
    w.set_rate(RATE);
    assert_eq!(w.fixwell.try_fix(&id), Err(Ok(Error::TooEarly)));
    w.advance_to(terms.fixing_time + FIX_WINDOW + 1);
    assert_eq!(w.fixwell.try_fix(&id), Err(Ok(Error::TooLate)));

    let (id, terms) = w.trade();
    w.fix_at(id, &terms, RATE);
    assert_eq!(w.fixwell.try_fix(&id), Err(Ok(Error::WrongStatus)));
}
