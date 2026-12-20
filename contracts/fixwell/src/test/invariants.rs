//! Property tests: random sequences of everything anyone can do, checking after
//! each step that the contract holds exactly what it owes.

use proptest::prelude::*;
use std::vec; // `prop_oneof!` needs the standard macro, not the SDK one.

use super::*;
use crate::math;

#[derive(Clone, Debug)]
enum Step {
    Open {
        alice: bool,
        buy: bool,
        notional: i128,
        rate: i128,
    },
    Accept {
        alice: bool,
        forward: u64,
    },
    Cancel {
        alice: bool,
        forward: u64,
    },
    TopUp {
        alice: bool,
        forward: u64,
        amount: i128,
    },
    Withdraw {
        alice: bool,
        amount: i128,
    },
    Rate(i128),
    Wait(u64),
    Mark(u64),
    Liquidate(u64),
    Fix(u64),
    Deliver {
        alice: bool,
        forward: u64,
    },
    CloseOut(u64),
}

fn step() -> impl Strategy<Value = Step> {
    let forward = 1u64..5;
    let rate = 9_500_000i128..12_000_000;
    prop_oneof![
        3 => (any::<bool>(), any::<bool>(), ONE..5_000 * ONE, rate.clone())
            .prop_map(|(alice, buy, notional, rate)| Step::Open { alice, buy, notional, rate }),
        4 => (any::<bool>(), forward.clone())
            .prop_map(|(alice, forward)| Step::Accept { alice, forward }),
        1 => (any::<bool>(), forward.clone())
            .prop_map(|(alice, forward)| Step::Cancel { alice, forward }),
        1 => (any::<bool>(), forward.clone(), 1..500 * ONE)
            .prop_map(|(alice, forward, amount)| Step::TopUp { alice, forward, amount }),
        1 => (any::<bool>(), 1..5_000 * ONE)
            .prop_map(|(alice, amount)| Step::Withdraw { alice, amount }),
        3 => rate.prop_map(Step::Rate),
        3 => (1u64..2 * HOUR).prop_map(Step::Wait),
        2 => forward.clone().prop_map(Step::Mark),
        2 => forward.clone().prop_map(Step::Liquidate),
        3 => forward.clone().prop_map(Step::Fix),
        5 => (any::<bool>(), forward.clone())
            .prop_map(|(alice, forward)| Step::Deliver { alice, forward }),
        2 => forward.prop_map(Step::CloseOut),
    ]
}

/// Failed calls are fine, they must just leave the books balanced.
fn run(w: &World, step: Step) {
    let env = &w.env;
    let f = &w.fixwell;
    let who = |alice: bool| if alice { &w.alice } else { &w.bob };
    match step {
        Step::Open {
            alice,
            buy,
            notional,
            rate,
        } => {
            let p = who(alice);
            let fixing_time = w.now() + HOUR;
            let terms = Terms {
                maker_side: if buy { Side::Buyer } else { Side::Seller },
                notional,
                rate,
                offer_expiry: fixing_time,
                fixing_time,
                deliver_by: fixing_time + FIX_WINDOW + HOUR,
                taker: None,
            };
            let sig = w.sign(p, "open", w.args2(p.id, terms.clone()));
            let _ = f.try_open(&p.id, &terms, &sig);
        }
        Step::Accept { alice, forward } => {
            if let Ok(Ok(fwd)) = f.try_forward(&forward) {
                let p = who(alice);
                let sig = w.accept_sig(p, forward, &fwd.terms);
                let _ = f.try_accept(&p.id, &forward, &fwd.terms, &sig);
            }
        }
        Step::Cancel { alice, forward } => {
            let p = who(alice);
            let sig = w.sign(p, "cancel", w.args2(p.id, forward));
            let _ = f.try_cancel(&p.id, &forward, &sig);
        }
        Step::TopUp {
            alice,
            forward,
            amount,
        } => {
            let p = who(alice);
            let args = soroban_sdk::vec![
                env,
                p.id.into_val(env),
                forward.into_val(env),
                amount.into_val(env),
            ];
            let sig = w.sign(p, "top_up", args);
            let _ = f.try_top_up(&p.id, &forward, &amount, &sig);
        }
        Step::Withdraw { alice, amount } => {
            let p = who(alice);
            let to: MuxedAddress = (&p.owner).into();
            let sig = w.withdraw_sig(p, &w.usdc, &to, amount);
            let _ = f.try_withdraw(&p.id, &w.usdc, &to, &amount, &sig);
        }
        Step::Rate(rate) => w.set_rate(rate),
        Step::Wait(seconds) => w.advance_to(w.now() + seconds),
        Step::Mark(id) => {
            let _ = f.try_mark(&id);
        }
        Step::Liquidate(id) => {
            let _ = f.try_liquidate(&id);
        }
        Step::Fix(id) => {
            let _ = f.try_fix(&id);
        }
        Step::Deliver { alice, forward } => {
            if let Ok(Ok(fwd)) = f.try_forward(&forward) {
                let p = who(alice);
                let rate = fwd.fixing.first().map_or(0, |x| x.price.rate);
                let sig = w.deliver_sig(p, forward, rate);
                let _ = f.try_deliver(&p.id, &forward, &rate, &sig);
            }
        }
        Step::CloseOut(id) => {
            let _ = f.try_close_out(&id);
        }
    }
}

proptest! {
    #![proptest_config(ProptestConfig { cases: 48, ..ProptestConfig::default() })]

    #[test]
    fn the_contract_always_holds_exactly_what_it_owes(
        steps in prop::collection::vec(step(), 10..60)
    ) {
        let w = World::new();
        for s in steps {
            run(&w, s);
            w.assert_solvent();
        }
        // However it went, every accepted forward can be finished by anyone.
        w.advance_to(w.now() + 3 * 24 * HOUR);
        for id in 1..=w.fixwell.forward_count() {
            if matches!(w.fixwell.forward(&id).status, Status::Active | Status::Fixed) {
                w.fixwell.close_out(&id);
            }
        }
        w.assert_solvent();
    }
}

proptest! {
    #[test]
    fn gains_and_losses_cancel_out(
        notional in ONE..1_000_000_000 * ONE,
        rate in 1_000_000i128..100_000_000,
        spot in 1_000_000i128..100_000_000,
    ) {
        let buyer = math::pnl(Side::Buyer, notional, rate, spot).unwrap();
        let seller = math::pnl(Side::Seller, notional, rate, spot).unwrap();
        prop_assert_eq!(buyer + seller, 0);
        prop_assert_eq!(buyer > 0, spot > rate && buyer != 0);
    }

    #[test]
    fn deviation_never_understates(
        value in 1i128..1_000_000_000_000,
        reference in 1i128..1_000_000_000_000,
    ) {
        let bps = math::deviation_bps(value, reference).unwrap();
        prop_assert!(bps * reference >= (value - reference).abs() * BPS);
    }
}
