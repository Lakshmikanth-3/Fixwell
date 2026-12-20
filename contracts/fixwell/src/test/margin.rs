use super::*;
use crate::Error;

// 1,000 EURC at 1.07: 53.5 USDC initial and 32.1 USDC maintenance margin.

#[test]
fn small_moves_raise_no_margin_call() {
    let w = World::new();
    let (id, _) = w.trade();
    w.set_rate(10_600_000);
    assert_eq!(w.fixwell.mark(&id), None);
}

#[test]
fn a_losing_buyer_is_called_and_can_cure() {
    let w = World::new();
    let (id, _) = w.trade();
    w.set_rate(10_400_000); // Alice is 30 USDC down, 23.5 left.
    let call = w.fixwell.mark(&id).unwrap();
    assert_eq!(call.side, Side::Buyer);
    assert_eq!(call.amount, 30 * ONE);
    assert_eq!(call.deadline, START + CURE);

    // Marking again later keeps the first deadline.
    w.advance_to(START + 100);
    assert_eq!(w.fixwell.mark(&id).unwrap().deadline, START + CURE);

    w.top_up(&w.alice, id, 10 * ONE);
    assert_eq!(
        w.fixwell.forward(&id).margin_call.first().unwrap().amount,
        20 * ONE
    );
    w.top_up(&w.alice, id, 20 * ONE);
    assert!(w.fixwell.forward(&id).margin_call.is_empty());

    w.advance_to(START + CURE + 1);
    w.set_rate(10_400_000);
    assert_eq!(
        w.fixwell.try_liquidate(&id),
        Err(Ok(Error::NotLiquidatable))
    );
    w.assert_solvent();
}

#[test]
fn a_losing_seller_is_called() {
    let w = World::new();
    let (id, _) = w.trade();
    w.set_rate(11_000_000);
    assert_eq!(w.fixwell.mark(&id).unwrap().side, Side::Seller);
}

#[test]
fn a_recovered_rate_clears_the_call() {
    let w = World::new();
    let (id, _) = w.trade();
    w.set_rate(10_400_000);
    w.fixwell.mark(&id);
    w.advance_to(START + 10);
    w.set_rate(RATE);
    assert_eq!(w.fixwell.mark(&id), None);
    assert!(w.fixwell.forward(&id).margin_call.is_empty());
}

#[test]
fn an_unanswered_call_leads_to_liquidation() {
    let w = World::new();
    let (id, _) = w.trade();
    w.set_rate(10_400_000);
    w.fixwell.mark(&id);
    w.advance_to(START + CURE);
    w.set_rate(10_400_000);
    assert_eq!(
        w.fixwell.try_liquidate(&id),
        Err(Ok(Error::NotLiquidatable))
    );
    w.advance_to(START + CURE + 1);
    w.fixwell.liquidate(&id);
    assert_eq!(w.usdc_of(&w.alice), (10_000 - 30) * ONE);
    assert_eq!(w.usdc_of(&w.bob), (10_000 + 30) * ONE);
    assert_eq!(w.fixwell.forward(&id).status, Status::Liquidated);
    w.assert_solvent();
}

#[test]
fn an_exhausted_margin_is_liquidated_at_once_and_caps_the_loss() {
    let w = World::new();
    let (id, _) = w.trade();
    w.set_rate(10_100_000); // 60 USDC loss against 53.5 margin.
    w.fixwell.liquidate(&id);
    assert_eq!(w.usdc_of(&w.alice), 10_000 * ONE - 535 * ONE / 10);
    assert_eq!(w.usdc_of(&w.bob), 10_000 * ONE + 535 * ONE / 10);
    w.assert_solvent();
}

#[test]
fn no_margining_once_the_fixing_time_is_reached() {
    let w = World::new();
    let (id, terms) = w.trade();
    w.advance_to(terms.fixing_time);
    w.set_rate(10_100_000);
    assert_eq!(w.fixwell.try_mark(&id), Err(Ok(Error::TooLate)));
    assert_eq!(w.fixwell.try_liquidate(&id), Err(Ok(Error::TooLate)));
}

#[test]
fn no_liquidation_without_a_price_quorum() {
    let w = World::new();
    let (id, _) = w.trade();
    w.advance_to(START + 2 * HOUR); // Both Reflector feeds are stale.
    w.link.set(&1_010_000_000_000_000_000, &w.now());
    assert_eq!(w.fixwell.try_liquidate(&id), Err(Ok(Error::NotEnoughFeeds)));
}
