//! ML-DSA-44 (FIPS 204) authorization, verified by the Protocol 30 host
//! function from CAP-87.
//!
//! Every instruction that can reduce an account's funds needs this signature
//! on top of the owner's normal Stellar authorization. Delivery needs only this
//! signature, so it can be relayed. A forged ed25519 signature alone is never
//! enough to trade, withdraw or settle.

use soroban_sdk::{vec, xdr::ToXdr, Bytes, BytesN, Env, IntoVal, Symbol, Val, Vec};

use crate::error::Error;
use crate::storage;
use crate::types::{Account, PqProof};

/// FIPS 204 context string. Separates these signatures from other uses of the key.
pub const CONTEXT: &[u8] = b"fixwell/v1";

/// XDR of `[network_id, contract, action, account, nonce, args]`.
pub fn message(env: &Env, action: &str, account: u64, nonce: u64, args: Vec<Val>) -> Bytes {
    let parts: Vec<Val> = vec![
        env,
        env.ledger().network_id().into_val(env),
        env.current_contract_address().into_val(env),
        Symbol::new(env, action).into_val(env),
        account.into_val(env),
        nonce.into_val(env),
        args.into_val(env),
    ];
    parts.to_xdr(env)
}

/// Fails if the key is not the account's. Traps if the signature is not valid.
pub fn verify(env: &Env, account: &Account, message: &Bytes, proof: &PqProof) -> Result<(), Error> {
    if key_hash(env, &proof.key) != account.pq_key_hash {
        return Err(Error::WrongPqKey);
    }
    let context = Bytes::from_slice(env, CONTEXT);
    env.crypto()
        .ml_dsa_44_verify(&proof.key, message, &proof.sig, &context);
    Ok(())
}

pub fn key_hash(env: &Env, key: &BytesN<1312>) -> BytesN<32> {
    env.crypto().sha256(key.as_ref()).to_bytes()
}

/// Owner authorization plus a single-use ML-DSA signature over the arguments.
pub fn authorize(
    env: &Env,
    action: &str,
    account: u64,
    args: Vec<Val>,
    proof: &PqProof,
) -> Result<(), Error> {
    let mut state = storage::account(env, account)?;
    state.owner.require_auth();
    let msg = message(env, action, account, state.nonce, args);
    verify(env, &state, &msg, proof)?;
    state.nonce += 1;
    storage::set_account(env, account, &state);
    Ok(())
}
