//! Life cycle of a forward. Callers are already authorized.

use soroban_sdk::{token::StellarAssetClient, vec, Env, Vec};

use crate::error::Error;
use crate::events;
use crate::math;
use crate::oracle;
use crate::storage;
use crate::types::{
    Config, Currency, Fixing, Forward, Leg, MarginCall, Side, Status, Terms, RATE_SCALE,
};

const MIN_NOTIONAL: i128 = 10_000_000; // 1 EURC
const MAX_NOTIONAL: i128 = 10_000_000_000_000_000_000; // 1 trillion EURC
const MIN_RATE: i128 = RATE_SCALE / 10;
const MAX_RATE: i128 = RATE_SCALE * 10;
const MAX_TENOR: u64 = 180 * 24 * 60 * 60;
/// Shortest time left to deliver when the fixing arrives at the last moment.
const MIN_DELIVERY_TIME: u64 = 60;

impl Forward {
    fn leg(&self, side: Side) -> &Leg {
        match side {
            Side::Buyer => &self.buyer,
            Side::Seller => &self.seller,
        }
    }

    fn leg_mut(&mut self, side: Side) -> &mut Leg {
        match side {
            Side::Buyer => &mut self.buyer,
            Side::Seller => &mut self.seller,
        }
    }

    fn side_of(&self, account: u64) -> Result<Side, Error> {
        if self.buyer.account == account {
            Ok(Side::Buyer)
        } else if self.seller.account == account {
            Ok(Side::Seller)
        } else {
            Err(Error::NotParty)
        }
    }

    /// What a side hands over at settlement.
    fn due(&self, side: Side) -> (Currency, i128) {
        match side {
            Side::Buyer => (Currency::Usdc, self.usdc_amount),
            Side::Seller => (Currency::Eurc, self.terms.notional),
        }
    }

    fn pnl(&self, side: Side, spot: i128) -> Result<i128, Error> {
        math::pnl(side, self.terms.notional, self.terms.rate, spot)
    }

    fn expect(&self, status: Status) -> Result<(), Error> {
        if self.status == status {
            Ok(())
        } else {
            Err(Error::WrongStatus)
        }
    }
}

fn save(env: &Env, id: u64, forward: &mut Forward, status: Status) {
    forward.status = status;
    storage::set_forward(env, id, forward);
    events::ForwardStatus { id, status }.publish(env);
}

fn check_terms(env: &Env, config: &Config, account: u64, t: &Terms) -> Result<(), Error> {
    let now = env.ledger().timestamp();
    let last_fix = t.fixing_time.checked_add(config.fix_window);
    let sound = (MIN_NOTIONAL..=MAX_NOTIONAL).contains(&t.notional)
        && (MIN_RATE..=MAX_RATE).contains(&t.rate)
        && now < t.offer_expiry
        && t.offer_expiry <= t.fixing_time
        && t.fixing_time <= now + MAX_TENOR
        && t.taker != Some(account)
        && last_fix.is_some_and(|last| {
            t.deliver_by >= last + MIN_DELIVERY_TIME && t.deliver_by <= last + MAX_TENOR
        });
    if sound {
        Ok(())
    } else {
        Err(Error::BadTerms)
    }
}

/// An issuer can freeze this contract's balance of a revocable asset. Refuse
/// new business when that has happened.
fn check_not_frozen(env: &Env, config: &Config) -> Result<(), Error> {
    let this = env.current_contract_address();
    for token in [&config.usdc, &config.eurc] {
        if !StellarAssetClient::new(env, token).authorized(&this) {
            return Err(Error::AssetFrozen);
        }
    }
    Ok(())
}

fn lock_margin(env: &Env, config: &Config, account: u64, usdc: i128) -> Result<Leg, Error> {
    let margin = math::bps(usdc, config.initial_margin_bps)?;
    storage::debit(env, account, Currency::Usdc, margin)?;
    Ok(Leg {
        account,
        margin,
        delivered: false,
    })
}

pub fn open(env: &Env, account: u64, terms: Terms) -> Result<u64, Error> {
    let config = storage::config(env);
    check_terms(env, &config, account, &terms)?;
    check_not_frozen(env, &config)?;
    storage::bump_instance(env);
    let usdc_amount = math::usdc_leg(terms.notional, terms.rate)?;
    let leg = lock_margin(env, &config, account, usdc_amount)?;
    let side = terms.maker_side;
    let mut forward = Forward {
        terms,
        status: Status::Offered,
        usdc_amount,
        buyer: Leg::default(),
        seller: Leg::default(),
        margin_call: Vec::new(env),
        fixing: Vec::new(env),
    };
    *forward.leg_mut(side) = leg;
    let id = storage::next_forward(env);
    save(env, id, &mut forward, Status::Offered);
    Ok(id)
}

pub fn cancel(env: &Env, account: u64, id: u64) -> Result<(), Error> {
    let mut forward = storage::forward(env, id)?;
    forward.expect(Status::Offered)?;
    let side = forward.side_of(account)?;
    storage::credit(env, account, Currency::Usdc, forward.leg(side).margin);
    save(env, id, &mut forward, Status::Cancelled);
    Ok(())
}

pub fn accept(env: &Env, account: u64, id: u64, terms: Terms) -> Result<(), Error> {
    let config = storage::config(env);
    let mut forward = storage::forward(env, id)?;
    forward.expect(Status::Offered)?;
    if forward.terms != terms {
        return Err(Error::TermsChanged);
    }
    if env.ledger().timestamp() >= terms.offer_expiry {
        return Err(Error::OfferExpired);
    }
    let maker = forward.leg(terms.maker_side).account;
    if account == maker || terms.taker.is_some_and(|only| only != account) {
        return Err(Error::NotParty);
    }
    check_not_frozen(env, &config)?;
    *forward.leg_mut(terms.maker_side.other()) =
        lock_margin(env, &config, account, forward.usdc_amount)?;
    save(env, id, &mut forward, Status::Active);
    Ok(())
}

pub fn top_up(env: &Env, account: u64, id: u64, amount: i128) -> Result<(), Error> {
    let mut forward = storage::forward(env, id)?;
    forward.expect(Status::Active)?;
    let side = forward.side_of(account)?;
    storage::debit(env, account, Currency::Usdc, amount)?;
    let leg = forward.leg_mut(side);
    leg.margin = math::add(leg.margin, amount)?;
    if let Some(mut call) = forward.margin_call.first().filter(|c| c.side == side) {
        call.amount -= amount;
        forward.margin_call = if call.amount > 0 {
            vec![env, call]
        } else {
            Vec::new(env)
        };
    }
    storage::set_forward(env, id, &forward);
    events::MarginAdded { id, side, amount }.publish(env);
    Ok(())
}

/// The losing side at `spot`, its loss, and its margin left after that loss.
fn exposure(forward: &Forward, spot: i128) -> Result<(Side, i128, i128), Error> {
    let buyer = forward.pnl(Side::Buyer, spot)?;
    let (side, loss) = if buyer < 0 {
        (Side::Buyer, -buyer)
    } else {
        (Side::Seller, buyer)
    };
    Ok((side, loss, forward.leg(side).margin - loss))
}

/// An active forward before its fixing, with the current guarded rate.
fn load_for_margining(env: &Env, config: &Config, id: u64) -> Result<(Forward, i128), Error> {
    let forward = storage::forward(env, id)?;
    forward.expect(Status::Active)?;
    let now = env.ledger().timestamp();
    if now >= forward.terms.fixing_time {
        return Err(Error::TooLate);
    }
    let spot = oracle::price_at(env, &config.guard, now)?.rate;
    Ok((forward, spot))
}

pub fn mark(env: &Env, id: u64) -> Result<Option<MarginCall>, Error> {
    let config = storage::config(env);
    let (mut forward, spot) = load_for_margining(env, &config, id)?;
    let (side, _, equity) = exposure(&forward, spot)?;
    let maintenance = math::bps(forward.usdc_amount, config.maintenance_margin_bps)?;

    let call = if equity >= maintenance {
        None
    } else {
        let initial = math::bps(forward.usdc_amount, config.initial_margin_bps)?;
        // Marking again must not extend a deadline that is already running.
        let deadline = match forward.margin_call.first() {
            Some(open) if open.side == side => open.deadline,
            _ => env.ledger().timestamp() + config.cure_period,
        };
        Some(MarginCall {
            side,
            amount: initial - equity,
            deadline,
        })
    };
    forward.margin_call = Vec::new(env);
    if let Some(c) = &call {
        forward.margin_call.push_back(c.clone());
        events::MarginCalled {
            id,
            side: c.side,
            amount: c.amount,
            deadline: c.deadline,
        }
        .publish(env);
    }
    storage::set_forward(env, id, &forward);
    Ok(call)
}

/// Moves up to `amount` of the payer's margin to the other side, returns the
/// rest of both margins, and ends the forward.
fn finish_from_margin(
    env: &Env,
    id: u64,
    mut forward: Forward,
    payer: Side,
    amount: i128,
    status: Status,
) -> Result<(), Error> {
    let from = forward.leg(payer);
    let to = forward.leg(payer.other());
    let paid = amount.clamp(0, from.margin);
    storage::credit(env, from.account, Currency::Usdc, from.margin - paid);
    storage::credit(env, to.account, Currency::Usdc, math::add(to.margin, paid)?);
    if paid > 0 {
        events::MarginPaid {
            id,
            to: payer.other(),
            amount: paid,
        }
        .publish(env);
    }
    forward.margin_call = Vec::new(env);
    save(env, id, &mut forward, status);
    Ok(())
}

pub fn liquidate(env: &Env, id: u64) -> Result<(), Error> {
    let config = storage::config(env);
    let (forward, spot) = load_for_margining(env, &config, id)?;
    let (side, loss, equity) = exposure(&forward, spot)?;
    let maintenance = math::bps(forward.usdc_amount, config.maintenance_margin_bps)?;
    let call_expired = forward
        .margin_call
        .first()
        .is_some_and(|c| c.side == side && env.ledger().timestamp() > c.deadline);
    if equity > 0 && !(call_expired && equity < maintenance) {
        return Err(Error::NotLiquidatable);
    }
    finish_from_margin(env, id, forward, side, loss, Status::Liquidated)
}

pub fn fix(env: &Env, id: u64) -> Result<Fixing, Error> {
    let config = storage::config(env);
    let mut forward = storage::forward(env, id)?;
    forward.expect(Status::Active)?;
    let now = env.ledger().timestamp();
    let at = forward.terms.fixing_time;
    if now < at + config.fix_delay {
        return Err(Error::TooEarly);
    }
    if now > at + config.fix_window {
        return Err(Error::TooLate);
    }
    let fixing = Fixing {
        price: oracle::price_at(env, &config.guard, at)?,
        ledger: env.ledger().sequence(),
        recorded_at: now,
    };
    events::Fixed {
        id,
        rate: fixing.price.rate,
        as_of: at,
    }
    .publish(env);
    forward.fixing.push_back(fixing.clone());
    forward.margin_call = Vec::new(env);
    save(env, id, &mut forward, Status::Fixed);
    Ok(fixing)
}

/// Delivery and close-out need a recorded fixing, or a fixing window that
/// passed without one (the feeds never reached a quorum).
fn check_fixing_done(env: &Env, config: &Config, forward: &Forward) -> Result<(), Error> {
    let window_closed = env.ledger().timestamp() > forward.terms.fixing_time + config.fix_window;
    match forward.status {
        Status::Fixed => Ok(()),
        Status::Active if window_closed => Ok(()),
        Status::Active => Err(Error::TooEarly),
        _ => Err(Error::WrongStatus),
    }
}

pub fn deliver(env: &Env, account: u64, id: u64, fixing_rate: i128) -> Result<Status, Error> {
    let config = storage::config(env);
    let mut forward = storage::forward(env, id)?;
    check_fixing_done(env, &config, &forward)?;
    if env.ledger().timestamp() > forward.terms.deliver_by {
        return Err(Error::TooLate);
    }
    if fixing_rate != forward.fixing.first().map_or(0, |f| f.price.rate) {
        return Err(Error::FixingMismatch);
    }
    let side = forward.side_of(account)?;
    if forward.leg(side).delivered {
        return Err(Error::AlreadyDelivered);
    }
    let (currency, amount) = forward.due(side);
    storage::debit(env, account, currency, amount)?;
    forward.leg_mut(side).delivered = true;
    events::Delivered { id, account, side }.publish(env);

    if !forward.leg(side.other()).delivered {
        storage::set_forward(env, id, &forward);
        return Ok(forward.status);
    }
    // Both currencies are in escrow: exchange them and release the margins.
    for receiver in [Side::Buyer, Side::Seller] {
        let leg = forward.leg(receiver);
        let (currency, amount) = forward.due(receiver.other());
        storage::credit(env, leg.account, currency, amount);
        storage::credit(env, leg.account, Currency::Usdc, leg.margin);
    }
    save(env, id, &mut forward, Status::Settled);
    Ok(Status::Settled)
}

pub fn close_out(env: &Env, id: u64) -> Result<(), Error> {
    let config = storage::config(env);
    let forward = storage::forward(env, id)?;
    check_fixing_done(env, &config, &forward)?;
    if env.ledger().timestamp() <= forward.terms.deliver_by {
        return Err(Error::TooEarly);
    }
    let buyer_gain = match forward.fixing.first() {
        Some(f) => forward.pnl(Side::Buyer, f.price.rate)?,
        None => 0,
    };
    // At most one side can have delivered, or the forward would be settled.
    let delivered = [Side::Buyer, Side::Seller]
        .into_iter()
        .find(|s| forward.leg(*s).delivered);

    let (payer, amount) = match delivered {
        Some(side) => {
            let (currency, amount) = forward.due(side);
            storage::credit(env, forward.leg(side).account, currency, amount);
            let gain = match side {
                Side::Buyer => buyer_gain,
                Side::Seller => -buyer_gain,
            };
            let penalty = math::bps(forward.usdc_amount, config.default_penalty_bps)?;
            // A defaulter never profits from a rate that moved its way.
            (side.other(), math::add(gain.max(0), penalty)?)
        }
        // Nobody delivered: settle the difference in cash.
        None if buyer_gain >= 0 => (Side::Seller, buyer_gain),
        None => (Side::Buyer, -buyer_gain),
    };
    finish_from_margin(env, id, forward, payer, amount, Status::ClosedOut)
}
