use soroban_sdk::{contracttype, panic_with_error, Address, BytesN, Env, IntoVal, TryFromVal, Val};

use crate::error::Error;
use crate::math;
use crate::types::{Account, Balance, Config, Currency, Forward};

#[contracttype]
#[derive(Clone)]
pub enum Key {
    Config,
    NextAccount,
    NextForward,
    /// Tokens owed to accounts, margins and escrows, per currency.
    Owed,
    Account(u64),
    AccountOf(Address),
    PqKey(u64),
    Balance(u64),
    Forward(u64),
    Credited(BytesN<32>),
}

/// Bump entries that have less than ~30 days left (at 5 s ledgers).
const TTL_THRESHOLD: u32 = 518_400;

pub fn bump_instance(env: &Env) {
    let max = env.storage().max_ttl();
    env.storage().instance().extend_ttl(TTL_THRESHOLD, max);
}

fn get<T: TryFromVal<Env, Val>>(env: &Env, key: &Key) -> Option<T> {
    env.storage().persistent().get(key)
}

fn set<T: IntoVal<Env, Val>>(env: &Env, key: &Key, value: &T) {
    let store = env.storage().persistent();
    store.set(key, value);
    store.extend_ttl(key, TTL_THRESHOLD, env.storage().max_ttl());
}

pub fn config(env: &Env) -> Config {
    env.storage().instance().get(&Key::Config).unwrap()
}

pub fn set_config(env: &Env, config: &Config) {
    env.storage().instance().set(&Key::Config, config);
}

fn next(env: &Env, key: Key) -> u64 {
    let store = env.storage().instance();
    let id: u64 = store.get(&key).unwrap_or(0) + 1;
    store.set(&key, &id);
    id
}

pub fn next_account(env: &Env) -> u64 {
    next(env, Key::NextAccount)
}

pub fn next_forward(env: &Env) -> u64 {
    next(env, Key::NextForward)
}

pub fn forward_count(env: &Env) -> u64 {
    env.storage().instance().get(&Key::NextForward).unwrap_or(0)
}

pub fn account(env: &Env, id: u64) -> Result<Account, Error> {
    get(env, &Key::Account(id)).ok_or(Error::UnknownAccount)
}

pub fn set_account(env: &Env, id: u64, account: &Account) {
    set(env, &Key::Account(id), account);
}

pub fn account_of(env: &Env, owner: &Address) -> Option<u64> {
    get(env, &Key::AccountOf(owner.clone()))
}

pub fn set_account_of(env: &Env, owner: &Address, id: u64) {
    set(env, &Key::AccountOf(owner.clone()), &id);
}

pub fn pq_key(env: &Env, id: u64) -> Result<BytesN<1312>, Error> {
    get(env, &Key::PqKey(id)).ok_or(Error::UnknownAccount)
}

pub fn set_pq_key(env: &Env, id: u64, key: &BytesN<1312>) {
    set(env, &Key::PqKey(id), key);
}

pub fn forward(env: &Env, id: u64) -> Result<Forward, Error> {
    get(env, &Key::Forward(id)).ok_or(Error::UnknownForward)
}

pub fn set_forward(env: &Env, id: u64, forward: &Forward) {
    set(env, &Key::Forward(id), forward);
}

/// Returns false if this transfer was credited before.
pub fn mark_credited(env: &Env, transfer: &BytesN<32>) -> bool {
    let key = Key::Credited(transfer.clone());
    if env.storage().persistent().has(&key) {
        return false;
    }
    set(env, &key, &true);
    true
}

pub fn balance(env: &Env, id: u64) -> Balance {
    get(env, &Key::Balance(id)).unwrap_or_default()
}

fn slot(balance: &mut Balance, currency: Currency) -> &mut i128 {
    match currency {
        Currency::Usdc => &mut balance.usdc,
        Currency::Eurc => &mut balance.eurc,
    }
}

pub fn credit(env: &Env, id: u64, currency: Currency, amount: i128) {
    if amount == 0 {
        return;
    }
    let mut b = balance(env, id);
    let s = slot(&mut b, currency);
    *s = math::add(*s, amount).unwrap_or_else(|e| panic_with_error!(env, e));
    set(env, &Key::Balance(id), &b);
}

pub fn debit(env: &Env, id: u64, currency: Currency, amount: i128) -> Result<(), Error> {
    let mut b = balance(env, id);
    let s = slot(&mut b, currency);
    if *s < amount {
        return Err(Error::InsufficientBalance);
    }
    *s -= amount;
    set(env, &Key::Balance(id), &b);
    Ok(())
}

pub fn owed(env: &Env) -> Balance {
    env.storage().instance().get(&Key::Owed).unwrap_or_default()
}

/// Record tokens entering (positive) or leaving (negative) the contract.
pub fn change_owed(env: &Env, currency: Currency, delta: i128) -> Result<(), Error> {
    let mut b = owed(env);
    let s = slot(&mut b, currency);
    *s = math::add(*s, delta)?;
    env.storage().instance().set(&Key::Owed, &b);
    Ok(())
}
