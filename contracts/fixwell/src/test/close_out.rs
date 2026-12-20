use super::*;
use crate::Error;

const PENALTY: i128 = 107 * ONE / 10; // 1% of 1,070 USDC

fn fixed(rate: i128) -> (World, u64, Terms) {
    let w = World::new();
    let (id, terms) = w.trade();
    w.fix_at(id, &terms, rate);
    (w, id, terms)
}

#[test]
fn the_defaulter_pays_the_rate_difference_and_a_penalty() {
    let (w, id, terms) = fixed(10_900_000);
    w.deliver(&w.alice, id, 10_900_000);
    w.advance_to(terms.deliver_by + 1);
    w.fixwell.close_out(&id);
    // Alice gets her USDC back, plus 20 USDC she lost by not buying at 1.07.
    assert_eq!(w.usdc_of(&w.alice), 10_020 * ONE + PENALTY);
    assert_eq!(w.usdc_of(&w.bob), 9_980 * ONE - PENALTY);
    assert_eq!(w.eurc_of(&w.alice), 10_000 * ONE);
    assert_eq!(w.fixwell.forward(&id).status, Status::ClosedOut);
    w.assert_solvent();
}

#[test]
fn a_defaulter_does_not_profit_from_a_favourable_rate() {
    let (w, id, terms) = fixed(10_900_000);
    // Bob, the side that is losing, delivers. Alice is winning but does not.
    w.deliver(&w.bob, id, 10_900_000);
    w.advance_to(terms.deliver_by + 1);
    w.fixwell.close_out(&id);
    assert_eq!(w.usdc_of(&w.bob), 10_000 * ONE + PENALTY);
    assert_eq!(w.eurc_of(&w.bob), 10_000 * ONE);
    assert_eq!(w.usdc_of(&w.alice), 10_000 * ONE - PENALTY);
    w.assert_solvent();
}

#[test]
fn when_nobody_delivers_the_difference_is_paid_in_cash() {
    let (w, id, terms) = fixed(10_500_000);
    w.advance_to(terms.deliver_by + 1);
    w.fixwell.close_out(&id);
    assert_eq!(w.usdc_of(&w.alice), 9_980 * ONE);
    assert_eq!(w.usdc_of(&w.bob), 10_020 * ONE);
    w.assert_solvent();
}

#[test]
fn compensation_is_capped_by_the_margin() {
    let (w, id, terms) = fixed(11_500_000);
    w.deliver(&w.alice, id, 11_500_000);
    w.advance_to(terms.deliver_by + 1);
    w.fixwell.close_out(&id);
    assert_eq!(w.usdc_of(&w.alice), 10_000 * ONE + 535 * ONE / 10);
    w.assert_solvent();
}

#[test]
fn close_out_waits_for_the_deadline_and_delivery_stops_there() {
    let (w, id, terms) = fixed(RATE);
    w.advance_to(terms.deliver_by);
    assert_eq!(w.fixwell.try_close_out(&id), Err(Ok(Error::TooEarly)));
    w.advance_to(terms.deliver_by + 1);
    let sig = w.deliver_sig(&w.alice, id, RATE);
    assert_eq!(
        w.fixwell.try_deliver(&w.alice.id, &id, &RATE, &sig),
        Err(Ok(Error::TooLate))
    );
    w.fixwell.close_out(&id);
    assert_eq!(w.fixwell.try_close_out(&id), Err(Ok(Error::WrongStatus)));
}

#[test]
fn without_a_fixing_the_exchange_still_works_at_the_agreed_rate() {
    let w = World::new();
    let (id, terms) = w.trade();
    let early = w.deliver_sig(&w.alice, id, 0);
    w.advance_to(terms.fixing_time + FIX_WINDOW);
    assert_eq!(
        w.fixwell.try_deliver(&w.alice.id, &id, &0, &early),
        Err(Ok(Error::TooEarly))
    );
    w.advance_to(terms.fixing_time + FIX_WINDOW + 1);
    w.deliver(&w.alice, id, 0);
    assert_eq!(w.deliver(&w.bob, id, 0), Status::Settled);
    assert_eq!(w.eurc_of(&w.alice), 11_000 * ONE);
    w.assert_solvent();
}

#[test]
fn without_a_fixing_or_delivery_both_margins_return() {
    let w = World::new();
    let (id, terms) = w.trade();
    w.advance_to(terms.deliver_by + 1);
    w.fixwell.close_out(&id);
    assert_eq!(w.usdc_of(&w.alice), 10_000 * ONE);
    assert_eq!(w.usdc_of(&w.bob), 10_000 * ONE);
    w.assert_solvent();
}
