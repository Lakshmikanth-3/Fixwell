use crate::error::Error;
use crate::types::{Side, BPS, RATE_SCALE};

pub fn mul_div(a: i128, b: i128, d: i128) -> Result<i128, Error> {
    a.checked_mul(b)
        .and_then(|x| x.checked_div(d))
        .ok_or(Error::Overflow)
}

pub fn add(a: i128, b: i128) -> Result<i128, Error> {
    a.checked_add(b).ok_or(Error::Overflow)
}

pub fn usdc_leg(notional: i128, rate: i128) -> Result<i128, Error> {
    mul_div(notional, rate, RATE_SCALE)
}

pub fn bps(amount: i128, bps: u32) -> Result<i128, Error> {
    mul_div(amount, bps as i128, BPS)
}

/// Gain (positive) or loss (negative) in USDC for `side` when EURC trades at
/// `spot` against the agreed `rate`. The two sides always sum to zero.
pub fn pnl(side: Side, notional: i128, rate: i128, spot: i128) -> Result<i128, Error> {
    let move_ = spot.checked_sub(rate).ok_or(Error::Overflow)?;
    let buyer = mul_div(notional, move_, RATE_SCALE)?;
    Ok(match side {
        Side::Buyer => buyer,
        Side::Seller => -buyer,
    })
}

pub fn deviation_bps(value: i128, reference: i128) -> Result<i128, Error> {
    let diff = value.checked_sub(reference).ok_or(Error::Overflow)?.abs();
    // Round up so that a feed just past the limit is never let through.
    let scaled = diff.checked_mul(BPS).ok_or(Error::Overflow)?;
    Ok((scaled + reference - 1) / reference)
}
