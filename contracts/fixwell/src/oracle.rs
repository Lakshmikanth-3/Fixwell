//! Price guard: reads every configured feed *as of a moment*, drops missing,
//! stale and deviating ones, and returns the median of the rest.
//!
//! Reading as of a moment matters for fixings. Whoever submits the fixing
//! transaction cannot shop for a better price by waiting, because prints newer
//! than the fixing time are ignored.

use soroban_sdk::{contractclient, contracttype, BytesN, Env, Vec, I256};

use crate::error::Error;
use crate::math;
use crate::types::{
    Asset, ChainlinkFeed, Feed, Guard, Price, Quote, QuoteStatus, Sep40Feed, RATE_SCALE,
};

/// SEP-40 records fetched per read. At Reflector's 5 minute resolution this
/// reaches back 100 minutes, which is why `fix_window` is at most an hour.
const SEP40_RECORDS: u32 = 20;
/// Chainlink rounds walked back at most.
const CHAINLINK_ROUNDS: u32 = 6;
const CHAINLINK_DECIMALS: u32 = 18;

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "Sep40Client")]
#[allow(dead_code)]
pub trait Sep40 {
    fn decimals(env: Env) -> u32;
    fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>>;
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Round {
    pub round_id: u64,
    pub answer: I256,
    pub timestamp: u64,
}

#[contractclient(name = "ChainlinkClient")]
#[allow(dead_code)]
pub trait Chainlink {
    fn latest_round(env: Env, data_id: BytesN<32>, decimals: u32) -> Round;
    fn get_round(env: Env, data_id: BytesN<32>, round_id: u64, decimals: u32) -> Round;
}

/// A positive print at some timestamp, in the feed's own decimals.
#[derive(Clone, Copy)]
struct Print {
    value: i128,
    timestamp: u64,
}

fn sep40_print(client: &Sep40Client, asset: &Asset, at: u64) -> Option<Print> {
    let records = client.try_prices(asset, &SEP40_RECORDS).ok()?.ok()??;
    records
        .iter()
        .filter(|p| p.timestamp <= at && p.price > 0)
        .max_by_key(|p| p.timestamp)
        .map(|p| Print {
            value: p.price,
            timestamp: p.timestamp,
        })
}

fn chainlink_print(client: &ChainlinkClient, id: &BytesN<32>, at: u64) -> Option<Print> {
    let mut round = client
        .try_latest_round(id, &CHAINLINK_DECIMALS)
        .ok()?
        .ok()?;
    for _ in 0..CHAINLINK_ROUNDS {
        if round.timestamp <= at {
            let value = round.answer.to_i128().filter(|v| *v > 0)?;
            return Some(Print {
                value,
                timestamp: round.timestamp,
            });
        }
        let previous = round.round_id.checked_sub(1)?;
        round = client
            .try_get_round(id, &previous, &CHAINLINK_DECIMALS)
            .ok()?
            .ok()?;
    }
    None
}

/// `base / denominator`, scaled to a rate.
fn to_rate(base: Print, denominator: i128, timestamp: u64) -> Option<Print> {
    let value = math::mul_div(base.value, RATE_SCALE, denominator).ok()?;
    (value > 0).then_some(Print { value, timestamp })
}

/// `base / quote` as of the older of the two prints. Decimals cancel out.
fn cross(base: Print, quote: Print) -> Option<Print> {
    to_rate(base, quote.value, base.timestamp.min(quote.timestamp))
}

fn read_sep40(env: &Env, feed: &Sep40Feed, at: u64) -> Option<Print> {
    let client = Sep40Client::new(env, &feed.contract);
    let base = sep40_print(&client, &feed.pair.get(0)?, at)?;
    match feed.pair.get(1) {
        Some(asset) => cross(base, sep40_print(&client, &asset, at)?),
        None => {
            let decimals = client.try_decimals().ok()?.ok()?;
            to_rate(base, 10i128.checked_pow(decimals)?, base.timestamp)
        }
    }
}

fn read_chainlink(env: &Env, feed: &ChainlinkFeed, at: u64) -> Option<Print> {
    let client = ChainlinkClient::new(env, &feed.proxy);
    let base = chainlink_print(&client, &feed.pair.get(0)?, at)?;
    match feed.pair.get(1) {
        Some(id) => cross(base, chainlink_print(&client, &id, at)?),
        None => to_rate(base, 10i128.pow(CHAINLINK_DECIMALS), base.timestamp),
    }
}

/// Median of the quotes still marked `Used`, or None if there are none.
fn median(env: &Env, quotes: &Vec<Quote>) -> Option<i128> {
    let mut sorted: Vec<i128> = Vec::new(env);
    for q in quotes.iter().filter(|q| q.status == QuoteStatus::Used) {
        let at = sorted.iter().position(|v| v > q.rate);
        sorted.insert(at.map_or(sorted.len(), |i| i as u32), q.rate);
    }
    let n = sorted.len();
    match n {
        0 => None,
        _ if n % 2 == 1 => sorted.get(n / 2),
        _ => Some((sorted.get(n / 2 - 1)? + sorted.get(n / 2)?) / 2),
    }
}

fn check_quorum(env: &Env, guard: &Guard, quotes: &Vec<Quote>) -> Result<(), Error> {
    let mut providers = Vec::new(env);
    let mut feeds = 0;
    for q in quotes.iter().filter(|q| q.status == QuoteStatus::Used) {
        feeds += 1;
        if !providers.contains(&q.provider) {
            providers.push_back(q.provider);
        }
    }
    if feeds < guard.min_feeds {
        return Err(Error::NotEnoughFeeds);
    }
    if providers.len() < guard.min_providers {
        return Err(Error::NotEnoughProviders);
    }
    Ok(())
}

pub fn price_at(env: &Env, guard: &Guard, at: u64) -> Result<Price, Error> {
    let mut quotes: Vec<Quote> = Vec::new(env);
    for source in guard.sources.iter() {
        let print = match &source.feed {
            Feed::Sep40(feed) => read_sep40(env, feed, at),
            Feed::Chainlink(feed) => read_chainlink(env, feed, at),
        };
        let (rate, timestamp, status) = match print {
            None => (0, 0, QuoteStatus::Missing),
            // Prints are never newer than `at`, so this cannot underflow.
            Some(p) if at - p.timestamp > source.max_age => {
                (p.value, p.timestamp, QuoteStatus::Stale)
            }
            Some(p) => (p.value, p.timestamp, QuoteStatus::Used),
        };
        quotes.push_back(Quote {
            name: source.name,
            provider: source.provider,
            rate,
            timestamp,
            status,
        });
    }

    check_quorum(env, guard, &quotes)?;
    let reference = median(env, &quotes).ok_or(Error::NotEnoughFeeds)?;
    for i in 0..quotes.len() {
        let mut q = quotes.get_unchecked(i);
        if q.status == QuoteStatus::Used
            && math::deviation_bps(q.rate, reference)? > guard.max_deviation_bps as i128
        {
            q.status = QuoteStatus::Deviating;
            quotes.set(i, q);
        }
    }
    check_quorum(env, guard, &quotes)?;
    let rate = median(env, &quotes).ok_or(Error::NotEnoughFeeds)?;

    Ok(Price {
        as_of: at,
        rate,
        quotes,
    })
}
