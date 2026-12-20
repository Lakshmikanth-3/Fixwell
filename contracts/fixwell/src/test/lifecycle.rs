use soroban_sdk::testutils::Address as _;

use super::*;
use crate::Error;

#[test]
fn both_sides_deliver_and_currencies_are_exchanged() {
    let w = World::new();
    let (id, terms) = w.trade();
    // 5% of 1,070 USDC is locked on each side.
    assert_eq!(w.usdc_of(&w.alice), 10_000 * ONE - 535 * ONE / 10);
    assert_eq!(w.usdc_of(&w.bob), 10_000 * ONE - 535 * ONE / 10);

    let fixing = w.fix_at(id, &terms, 10_900_000);
    assert_eq!(fixing.price.rate, 10_900_000);
    assert_eq!(fixing.price.as_of, terms.fixing_time);

    assert_eq!(w.deliver(&w.alice, id, 10_900_000), Status::Fixed);
    w.assert_solvent();
    assert_eq!(w.deliver(&w.bob, id, 10_900_000), Status::Settled);

    // The agreed 1.07 applies, not the 1.09 the market moved to.
    assert_eq!(w.usdc_of(&w.alice), (10_000 - 1_070) * ONE);
    assert_eq!(w.eurc_of(&w.alice), 11_000 * ONE);
    assert_eq!(w.usdc_of(&w.bob), (10_000 + 1_070) * ONE);
    assert_eq!(w.eurc_of(&w.bob), 9_000 * ONE);
    w.assert_solvent();
}

#[test]
fn maker_can_be_the_seller() {
    let w = World::new();
    let mut terms = w.terms();
    terms.maker_side = Side::Seller;
    let id = w.open(&w.alice, &terms);
    w.accept(&w.bob, id, &terms);
    let f = w.fixwell.forward(&id);
    assert_eq!(f.seller.account, w.alice.id);
    assert_eq!(f.buyer.account, w.bob.id);
}

#[test]
fn delivery_needs_no_stellar_authorization() {
    let w = World::new();
    let (id, terms) = w.trade();
    w.fix_at(id, &terms, RATE);
    let sig = w.deliver_sig(&w.alice, id, RATE);
    // From here on every require_auth call would fail.
    w.env.set_auths(&[]);
    w.fixwell.deliver(&w.alice.id, &id, &RATE, &sig);
    assert!(w.fixwell.forward(&id).buyer.delivered);
}

/// A delivery for Alice signed with a stranger's key.
fn forged_delivery(w: &World, id: u64) -> PqProof {
    let (public, key) = keypair(&w.env, 9);
    let mallory = Party {
        id: w.alice.id,
        owner: w.alice.owner.clone(),
        public,
        key,
    };
    w.deliver_sig(&mallory, id, RATE)
}

#[test]
fn delivery_with_a_strangers_key_is_refused() {
    let w = World::new();
    let (id, terms) = w.trade();
    w.fix_at(id, &terms, RATE);
    let forged = forged_delivery(&w, id);
    assert_eq!(
        w.fixwell.try_deliver(&w.alice.id, &id, &RATE, &forged),
        Err(Ok(Error::WrongPqKey))
    );
}

#[test]
#[should_panic(expected = "Error(Crypto, InvalidInput)")]
fn delivery_claiming_the_right_key_needs_its_signature() {
    let w = World::new();
    let (id, terms) = w.trade();
    w.fix_at(id, &terms, RATE);
    let mut forged = forged_delivery(&w, id);
    forged.key = w.alice.public.clone();
    w.fixwell.deliver(&w.alice.id, &id, &RATE, &forged);
}

#[test]
fn a_signature_for_one_forward_does_not_deliver_another() {
    let w = World::new();
    let (first, terms) = w.trade();
    let (second, _) = w.trade();
    w.fix_at(first, &terms, RATE);
    w.fixwell.fix(&second);
    let sig = w.deliver_sig(&w.alice, first, RATE);
    assert!(w
        .fixwell
        .try_deliver(&w.alice.id, &second, &RATE, &sig)
        .is_err());
    // Nor the same one twice.
    w.fixwell.deliver(&w.alice.id, &first, &RATE, &sig);
    assert_eq!(
        w.fixwell.try_deliver(&w.alice.id, &first, &RATE, &sig),
        Err(Ok(Error::AlreadyDelivered))
    );
}

#[test]
fn delivery_must_name_the_recorded_fixing() {
    let w = World::new();
    let (id, terms) = w.trade();
    w.fix_at(id, &terms, RATE);
    let sig = w.deliver_sig(&w.alice, id, RATE + 1);
    assert_eq!(
        w.fixwell.try_deliver(&w.alice.id, &id, &(RATE + 1), &sig),
        Err(Ok(Error::FixingMismatch))
    );
}

#[test]
fn used_signatures_cannot_be_replayed() {
    let w = World::new();
    let terms = w.terms();
    let sig = w.sign(&w.alice, "open", w.args2(w.alice.id, terms.clone()));
    w.fixwell.open(&w.alice.id, &terms, &sig);
    assert!(w.fixwell.try_open(&w.alice.id, &terms, &sig).is_err());
}

#[test]
fn trading_needs_the_owner_as_well_as_the_ml_dsa_key() {
    let w = World::new();
    let terms = w.terms();
    let sig = w.sign(&w.alice, "open", w.args2(w.alice.id, terms.clone()));
    w.env.set_auths(&[]);
    assert!(w.fixwell.try_open(&w.alice.id, &terms, &sig).is_err());
}

#[test]
fn an_offer_can_be_cancelled_until_it_is_accepted() {
    let w = World::new();
    let terms = w.terms();
    let id = w.open(&w.alice, &terms);
    let sig = w.sign(&w.bob, "cancel", w.args2(w.bob.id, id));
    assert_eq!(
        w.fixwell.try_cancel(&w.bob.id, &id, &sig),
        Err(Ok(Error::NotParty))
    );
    let sig = w.sign(&w.alice, "cancel", w.args2(w.alice.id, id));
    w.fixwell.cancel(&w.alice.id, &id, &sig);
    assert_eq!(w.usdc_of(&w.alice), 10_000 * ONE);
    assert_eq!(w.fixwell.forward(&id).status, Status::Cancelled);

    let (id, _) = w.trade();
    let sig = w.sign(&w.alice, "cancel", w.args2(w.alice.id, id));
    assert_eq!(
        w.fixwell.try_cancel(&w.alice.id, &id, &sig),
        Err(Ok(Error::WrongStatus))
    );
}

#[test]
fn accept_checks_who_when_and_what() {
    let w = World::new();
    let mut terms = w.terms();
    terms.taker = Some(99);
    let id = w.open(&w.alice, &terms);
    let sig = w.accept_sig(&w.bob, id, &terms);
    assert_eq!(
        w.fixwell.try_accept(&w.bob.id, &id, &terms, &sig),
        Err(Ok(Error::NotParty))
    );

    let terms = w.terms();
    let id = w.open(&w.alice, &terms);
    let sig = w.accept_sig(&w.alice, id, &terms);
    assert_eq!(
        w.fixwell.try_accept(&w.alice.id, &id, &terms, &sig),
        Err(Ok(Error::NotParty))
    );

    let mut shown = terms.clone();
    shown.rate -= 100_000;
    let sig = w.accept_sig(&w.bob, id, &shown);
    assert_eq!(
        w.fixwell.try_accept(&w.bob.id, &id, &shown, &sig),
        Err(Ok(Error::TermsChanged))
    );

    w.advance_to(terms.offer_expiry);
    let sig = w.accept_sig(&w.bob, id, &terms);
    assert_eq!(
        w.fixwell.try_accept(&w.bob.id, &id, &terms, &sig),
        Err(Ok(Error::OfferExpired))
    );
}

#[test]
fn bad_terms_are_refused() {
    let w = World::new();
    let good = w.terms();
    let cases: [fn(&mut Terms); 8] = [
        |t| t.notional = ONE - 1,
        |t| t.notional = i128::MAX,
        |t| t.rate = 0,
        |t| t.offer_expiry = START,
        |t| t.offer_expiry = t.fixing_time + 1,
        |t| t.fixing_time = u64::MAX,
        |t| t.deliver_by = t.fixing_time + FIX_WINDOW,
        |t| t.taker = Some(1),
    ];
    assert_eq!(w.alice.id, 1);
    for (i, change) in cases.iter().enumerate() {
        let mut terms = good.clone();
        change(&mut terms);
        let sig = w.sign(&w.alice, "open", w.args2(w.alice.id, terms.clone()));
        assert_eq!(
            w.fixwell.try_open(&w.alice.id, &terms, &sig),
            Err(Ok(Error::BadTerms)),
            "case {i}"
        );
    }
}

#[test]
fn margin_must_be_affordable() {
    let w = World::new();
    let mut terms = w.terms();
    terms.notional = 200_000 * ONE;
    let sig = w.sign(&w.alice, "open", w.args2(w.alice.id, terms.clone()));
    assert_eq!(
        w.fixwell.try_open(&w.alice.id, &terms, &sig),
        Err(Ok(Error::InsufficientBalance))
    );
}

#[test]
fn rotated_key_replaces_the_old_one() {
    let mut w = World::new();
    let (public, key) = keypair(&w.env, 7);
    let sig = w.sign(&w.alice, "rotate_key", w.args2(w.alice.id, public.clone()));
    w.fixwell.rotate_key(&w.alice.id, &public, &sig);
    let terms = w.terms();
    let old = w.sign(&w.alice, "open", w.args2(w.alice.id, terms.clone()));
    assert!(w.fixwell.try_open(&w.alice.id, &terms, &old).is_err());
    w.alice.public = public;
    w.alice.key = key;
    w.open(&w.alice, &terms);
}

#[test]
fn one_account_per_owner() {
    let w = World::new();
    let (public, _) = keypair(&w.env, 8);
    assert_eq!(
        w.fixwell.try_register(&w.alice.owner, &public),
        Err(Ok(Error::AlreadyRegistered))
    );
    let id = w.fixwell.register(&Address::generate(&w.env), &public);
    assert_eq!(id, 3);
}
