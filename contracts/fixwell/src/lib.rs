#![no_std]
//! Fixwell: deliverable USDC/EURC forwards on Stellar.
//!
//! Two accounts lock an exchange rate and post USDC margin. At the fixing time
//! the contract records a guarded median EUR/USD rate. Each side then delivers
//! its currency with an ML-DSA signed instruction, and the second delivery
//! exchanges both. If a side does not deliver, its margin compensates the other.

mod cctp;
mod error;
mod events;
mod forwards;
mod math;
mod oracle;
mod pq;
mod storage;
mod types;

#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractimpl, token, vec, Address, Bytes, BytesN, Env, Executable, IntoVal,
    MuxedAddress, String,
};

pub use error::Error;
pub use types::*;

const TOKEN_DECIMALS: u32 = 7;
const MAX_FIX_WINDOW: u64 = 3_600;

#[contract]
pub struct Fixwell;

fn currency_of(config: &Config, token: &Address) -> Result<Currency, Error> {
    if *token == config.usdc {
        Ok(Currency::Usdc)
    } else if *token == config.eurc {
        Ok(Currency::Eurc)
    } else {
        Err(Error::UnsupportedToken)
    }
}

/// The token must be the built-in Stellar Asset Contract of the expected issuer.
fn check_asset(env: &Env, token: &Address, name: &String) -> Result<(), Error> {
    if token.executable() != Some(Executable::StellarAsset) {
        return Err(Error::AssetMismatch);
    }
    let client = token::Client::new(env, token);
    if client.name() != *name || client.decimals() != TOKEN_DECIMALS {
        return Err(Error::AssetMismatch);
    }
    Ok(())
}

fn positive(amount: i128) -> Result<(), Error> {
    if amount > 0 {
        Ok(())
    } else {
        Err(Error::BadAmount)
    }
}

/// Tokens have entered the contract on behalf of `account`.
fn received(env: &Env, account: u64, currency: Currency, amount: i128) -> Result<(), Error> {
    storage::change_owed(env, currency, amount)?;
    storage::credit(env, account, currency, amount);
    Ok(())
}

#[contractimpl]
impl Fixwell {
    /// There is no admin and no upgrade path: the configuration is final.
    pub fn __constructor(env: Env, config: Config) -> Result<(), Error> {
        let guard = &config.guard;
        let sound = config.usdc != config.eurc
            && guard.min_feeds >= 2
            && guard.min_feeds <= guard.sources.len()
            && guard.min_providers >= 1
            && guard.min_providers <= guard.min_feeds
            && guard.max_deviation_bps > 0
            && (guard.max_deviation_bps as i128) < BPS
            && config.maintenance_margin_bps > 0
            && config.maintenance_margin_bps < config.initial_margin_bps
            && (config.initial_margin_bps as i128) < BPS
            && (config.default_penalty_bps as i128) < BPS
            && config.fix_delay < config.fix_window
            && config.fix_window <= MAX_FIX_WINDOW;
        if !sound {
            return Err(Error::BadConfig);
        }
        check_asset(&env, &config.usdc, &config.usdc_name)?;
        check_asset(&env, &config.eurc, &config.eurc_name)?;
        storage::set_config(&env, &config);
        Ok(())
    }

    // ---- Accounts and funds ----

    /// Opens an account and binds an ML-DSA-44 key to it. The returned number is
    /// also the muxed id of the account's deposit address.
    pub fn register(env: Env, owner: Address, pq_key: BytesN<1312>) -> Result<u64, Error> {
        owner.require_auth();
        if storage::account_of(&env, &owner).is_some() {
            return Err(Error::AlreadyRegistered);
        }
        let id = storage::next_account(&env);
        let state = Account {
            owner: owner.clone(),
            pq_key_hash: pq::key_hash(&env, &pq_key),
            nonce: 0,
        };
        storage::set_account(&env, id, &state);
        storage::set_account_of(&env, &owner, id);
        events::Registered { account: id, owner }.publish(&env);
        Ok(id)
    }

    /// Replaces the ML-DSA key. The current key must approve its successor.
    pub fn rotate_key(
        env: Env,
        account: u64,
        new_key: BytesN<1312>,
        proof: PqProof,
    ) -> Result<(), Error> {
        let args = vec![&env, account.into_val(&env), new_key.into_val(&env)];
        pq::authorize(&env, "rotate_key", account, args, &proof)?;
        let mut state = storage::account(&env, account)?;
        state.pq_key_hash = pq::key_hash(&env, &new_key);
        storage::set_account(&env, account, &state);
        events::KeyRotated { account }.publish(&env);
        Ok(())
    }

    /// Pulls tokens from `from` and credits the account named by `to`, this
    /// contract's muxed address.
    pub fn deposit(
        env: Env,
        from: Address,
        token: Address,
        to: MuxedAddress,
        amount: i128,
    ) -> Result<(), Error> {
        from.require_auth();
        positive(amount)?;
        let this = env.current_contract_address();
        // The contract paying itself would credit tokens it already holds.
        if from == this {
            return Err(Error::BadDepositAddress);
        }
        let account = match to.id() {
            Some(id) if to.address() == this => id,
            _ => return Err(Error::BadDepositAddress),
        };
        let currency = currency_of(&storage::config(&env), &token)?;
        storage::account(&env, account)?;
        token::Client::new(&env, &token).transfer(&from, &to, &amount);
        received(&env, account, currency, amount)?;
        events::Deposited {
            account,
            currency,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Credits a plain token transfer that was sent straight to a muxed deposit
    /// address. Contracts cannot read events, so the configured attributor
    /// reports which account the transfer named. It can never credit more than
    /// the contract holds beyond what it already owes.
    pub fn credit_transfer(
        env: Env,
        account: u64,
        token: Address,
        amount: i128,
        transfer: BytesN<32>,
    ) -> Result<(), Error> {
        let config = storage::config(&env);
        config.attributor.require_auth();
        positive(amount)?;
        storage::account(&env, account)?;
        let currency = currency_of(&config, &token)?;
        if !storage::mark_credited(&env, &transfer) {
            return Err(Error::TransferAlreadyCredited);
        }
        if amount > Self::unattributed(env.clone(), token)? {
            return Err(Error::ExceedsUnattributed);
        }
        received(&env, account, currency, amount)?;
        events::TransferCredited {
            account,
            transfer,
            currency,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Completes a CCTP transfer from another chain and credits the account
    /// named in its hook data. Anyone can submit it.
    pub fn deposit_cctp(env: Env, message: Bytes, attestation: Bytes) -> Result<i128, Error> {
        let config = storage::config(&env);
        let account = cctp::recipient_account(&env, &message)?;
        storage::account(&env, account)?;
        let this = env.current_contract_address();
        let usdc = token::Client::new(&env, &config.usdc);
        let before = usdc.balance(&this);
        let minted = cctp::TransmitterClient::new(&env, &config.cctp_transmitter).receive_message(
            &this,
            &message,
            &attestation,
        );
        let amount = usdc.balance(&this) - before;
        if !minted || amount <= 0 {
            return Err(Error::CctpMintFailed);
        }
        received(&env, account, Currency::Usdc, amount)?;
        events::CctpDeposited { account, amount }.publish(&env);
        Ok(amount)
    }

    /// Sends free balance to any Stellar address, muxed ones included.
    pub fn withdraw(
        env: Env,
        account: u64,
        token: Address,
        to: MuxedAddress,
        amount: i128,
        proof: PqProof,
    ) -> Result<(), Error> {
        let args = vec![
            &env,
            account.into_val(&env),
            token.into_val(&env),
            to.into_val(&env),
            amount.into_val(&env),
        ];
        pq::authorize(&env, "withdraw", account, args, &proof)?;
        positive(amount)?;
        let this = env.current_contract_address();
        // Paying ourselves would strand the tokens as unattributed.
        if to.address() == this {
            return Err(Error::BadDepositAddress);
        }
        let currency = currency_of(&storage::config(&env), &token)?;
        storage::debit(&env, account, currency, amount)?;
        storage::change_owed(&env, currency, -amount)?;
        token::Client::new(&env, &token).transfer(&this, &to, &amount);
        events::Withdrawn {
            account,
            currency,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    // ---- Forwards ----

    /// Offers a forward and locks the maker's margin.
    pub fn open(env: Env, account: u64, terms: Terms, proof: PqProof) -> Result<u64, Error> {
        let args = vec![&env, account.into_val(&env), terms.into_val(&env)];
        pq::authorize(&env, "open", account, args, &proof)?;
        forwards::open(&env, account, terms)
    }

    /// Withdraws an offer nobody has accepted.
    pub fn cancel(env: Env, account: u64, id: u64, proof: PqProof) -> Result<(), Error> {
        let args = vec![&env, account.into_val(&env), id.into_val(&env)];
        pq::authorize(&env, "cancel", account, args, &proof)?;
        forwards::cancel(&env, account, id)
    }

    /// Takes the other side. The taker signs the full terms, so a wrong display
    /// of offer `id` cannot bind it to something else.
    pub fn accept(
        env: Env,
        account: u64,
        id: u64,
        terms: Terms,
        proof: PqProof,
    ) -> Result<(), Error> {
        let args = vec![
            &env,
            account.into_val(&env),
            id.into_val(&env),
            terms.into_val(&env),
        ];
        pq::authorize(&env, "accept", account, args, &proof)?;
        forwards::accept(&env, account, id, terms)
    }

    /// Adds margin from the account's free USDC.
    pub fn top_up(
        env: Env,
        account: u64,
        id: u64,
        amount: i128,
        proof: PqProof,
    ) -> Result<(), Error> {
        let args = vec![
            &env,
            account.into_val(&env),
            id.into_val(&env),
            amount.into_val(&env),
        ];
        pq::authorize(&env, "top_up", account, args, &proof)?;
        positive(amount)?;
        forwards::top_up(&env, account, id, amount)
    }

    /// Revalues a forward and raises or clears its margin call. Anyone can call.
    pub fn mark(env: Env, id: u64) -> Result<Option<MarginCall>, Error> {
        forwards::mark(&env, id)
    }

    /// Closes a forward whose margin call expired unanswered, or whose losing
    /// side has no margin left. Anyone can call.
    pub fn liquidate(env: Env, id: u64) -> Result<(), Error> {
        forwards::liquidate(&env, id)
    }

    /// Records the rate as of the agreed fixing time. Anyone can call.
    pub fn fix(env: Env, id: u64) -> Result<Fixing, Error> {
        forwards::fix(&env, id)
    }

    /// Delivers one side's currency. Authorized only by the ML-DSA signature,
    /// so anyone can relay it. `fixing_rate` is the recorded fixing, or 0 if
    /// the fixing window passed without one. The second delivery settles.
    pub fn deliver(
        env: Env,
        account: u64,
        id: u64,
        fixing_rate: i128,
        proof: PqProof,
    ) -> Result<Status, Error> {
        let args = vec![
            &env,
            account.into_val(&env),
            id.into_val(&env),
            fixing_rate.into_val(&env),
        ];
        // One delivery per side and forward, so no nonce is needed.
        let message = pq::message(&env, "deliver", account, 0, args);
        let state = storage::account(&env, account)?;
        pq::verify(&env, &state, &message, &proof)?;
        forwards::deliver(&env, account, id, fixing_rate)
    }

    /// After the delivery deadline, returns what was delivered and pays the
    /// damaged side out of the other side's margin. Anyone can call.
    pub fn close_out(env: Env, id: u64) -> Result<(), Error> {
        forwards::close_out(&env, id)
    }

    // ---- Views ----

    pub fn config(env: Env) -> Config {
        storage::config(&env)
    }

    pub fn account(env: Env, id: u64) -> Result<Account, Error> {
        storage::account(&env, id)
    }

    pub fn account_of(env: Env, owner: Address) -> Option<u64> {
        storage::account_of(&env, &owner)
    }

    pub fn balance(env: Env, account: u64) -> Balance {
        storage::balance(&env, account)
    }

    pub fn forward(env: Env, id: u64) -> Result<Forward, Error> {
        storage::forward(&env, id)
    }

    /// Number of forwards ever offered; ids run from 1 to this.
    pub fn forward_count(env: Env) -> u64 {
        storage::forward_count(&env)
    }

    /// The guarded EUR/USD rate right now, with every source's answer.
    pub fn price(env: Env) -> Result<Price, Error> {
        let guard = storage::config(&env).guard;
        oracle::price_at(&env, &guard, env.ledger().timestamp())
    }

    /// Everything the contract owes, per currency.
    pub fn owed(env: Env) -> Balance {
        storage::owed(&env)
    }

    /// Tokens received by plain transfer and not yet credited to anyone.
    pub fn unattributed(env: Env, token: Address) -> Result<i128, Error> {
        let currency = currency_of(&storage::config(&env), &token)?;
        let held = token::Client::new(&env, &token).balance(&env.current_contract_address());
        let owed = storage::owed(&env);
        Ok(match currency {
            Currency::Usdc => held - owed.usdc,
            Currency::Eurc => held - owed.eurc,
        })
    }
}
