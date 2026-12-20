//! Stand-ins for the oracle contracts and Circle's transmitter.

use soroban_sdk::token::StellarAssetClient;
use soroban_sdk::xdr::{ContractId, Hash, MuxedContract, ScAddress, ScVal, ToXdr as _};
use soroban_sdk::{
    contract, contractimpl, symbol_short, Address, Bytes, BytesN, Env, MuxedAddress, TryFromVal,
    Val, Vec, I256,
};

use crate::oracle::{PriceData, Round};
use crate::types::Asset;

pub fn muxed_contract(env: &Env, contract: &Address, id: u64) -> MuxedAddress {
    let ScAddress::Contract(contract_id) = ScAddress::from(contract) else {
        panic!("not a contract");
    };
    let ContractId(Hash(hash)) = contract_id;
    let address = ScVal::Address(ScAddress::MuxedContract(MuxedContract {
        id,
        contract_id: ContractId(Hash(hash)),
    }));
    let val = Val::try_from_val(env, &address).unwrap();
    MuxedAddress::try_from_val(env, &val).unwrap()
}

#[contract]
pub struct MockSep40;

#[contractimpl]
impl MockSep40 {
    pub fn __constructor(env: Env, decimals: u32) {
        env.storage()
            .instance()
            .set(&symbol_short!("decimals"), &decimals);
    }

    pub fn set(env: Env, asset: Asset, price: i128, timestamp: u64) {
        let store = env.storage().instance();
        let mut all: Vec<PriceData> = store.get(&asset).unwrap_or(Vec::new(&env));
        if all.first().is_some_and(|p| p.timestamp == timestamp) {
            all.pop_front();
        }
        all.push_front(PriceData { price, timestamp });
        store.set(&asset, &all);
    }

    pub fn clear(env: Env, asset: Asset) {
        env.storage().instance().remove(&asset);
    }

    pub fn decimals(env: Env) -> u32 {
        let store = env.storage().instance();
        store.get(&symbol_short!("decimals")).unwrap()
    }

    pub fn prices(env: Env, asset: Asset, records: u32) -> Option<Vec<PriceData>> {
        let all: Vec<PriceData> = env.storage().instance().get(&asset)?;
        Some(all.slice(0..records.min(all.len())))
    }
}

/// Rounds are numbered from 1. Reading an unknown round traps, like the proxy.
#[contract]
pub struct MockChainlink;

#[contractimpl]
impl MockChainlink {
    pub fn set(env: Env, answer: i128, timestamp: u64) {
        let store = env.storage().instance();
        let round_id = store.get(&symbol_short!("last")).unwrap_or(0u64) + 1;
        let round = Round {
            round_id,
            answer: I256::from_i128(&env, answer),
            timestamp,
        };
        store.set(&round_id, &round);
        store.set(&symbol_short!("last"), &round_id);
    }

    pub fn latest_round(env: Env, data_id: BytesN<32>, decimals: u32) -> Round {
        let last = env
            .storage()
            .instance()
            .get(&symbol_short!("last"))
            .unwrap();
        Self::get_round(env, data_id, last, decimals)
    }

    pub fn get_round(env: Env, _data_id: BytesN<32>, round_id: u64, decimals: u32) -> Round {
        assert_eq!(decimals, 18);
        env.storage().instance().get(&round_id).unwrap()
    }
}

/// Mints the amount found in the burn message, as Circle's contracts would
/// after checking the attestation. An empty attestation is refused.
#[contract]
pub struct MockTransmitter;

#[contractimpl]
impl MockTransmitter {
    pub fn __constructor(env: Env, usdc: Address) {
        env.storage().instance().set(&symbol_short!("usdc"), &usdc);
    }

    pub fn receive_message(env: Env, caller: Address, message: Bytes, attestation: Bytes) -> bool {
        caller.require_auth();
        if attestation.is_empty() {
            return false;
        }
        let word: BytesN<16> = message.slice(148 + 68 + 16..148 + 100).try_into().unwrap();
        let six_decimals = i128::from_be_bytes(word.to_array());
        let usdc: Address = env
            .storage()
            .instance()
            .get(&symbol_short!("usdc"))
            .unwrap();
        StellarAssetClient::new(&env, &usdc).mint(&caller, &(six_decimals * 10));
        true
    }
}

/// A CCTP v2 burn message with this layout's offsets and `hook` attached.
pub fn cctp_message(
    env: &Env,
    mint_recipient: &Address,
    destination_caller: &Address,
    six_decimals: i128,
    hook: &Bytes,
) -> Bytes {
    // A contract address in XDR is tags followed by its 32 byte hash.
    let hash = |a: &Address| {
        let xdr = a.clone().to_xdr(env);
        xdr.slice(xdr.len() - 32..)
    };
    let zeros = |n: usize| Bytes::from_slice(env, &[0u8; 256][..n]);
    let mut m = zeros(108);
    m.append(&hash(destination_caller));
    m.append(&zeros(8 + 4 + 32));
    m.append(&hash(mint_recipient));
    m.append(&zeros(16));
    m.append(&Bytes::from_slice(env, &six_decimals.to_be_bytes()));
    m.append(&zeros(32 * 4));
    m.append(hook);
    m
}
