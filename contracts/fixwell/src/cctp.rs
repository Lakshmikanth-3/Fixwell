//! Inbound USDC from other chains through Circle CCTP v2.
//!
//! The sender burns USDC on the source chain with this contract as both
//! `mintRecipient` and `destinationCaller`, and puts the muxed deposit address
//! (`W...`) in `hookData`. Only this contract can then complete the message, so
//! the mint and the credit always happen in the same transaction.

use soroban_sdk::{
    address_payload::AddressPayload, contractclient, Address, Bytes, BytesN, Env, MuxedAddress,
};

use crate::error::Error;

#[contractclient(name = "TransmitterClient")]
#[allow(dead_code)]
pub trait Transmitter {
    fn receive_message(env: Env, caller: Address, message: Bytes, attestation: Bytes) -> bool;
}

// CCTP v2 message layout: a 148 byte header, then the burn message body.
const HEADER: u32 = 148;
const DESTINATION_CALLER: u32 = 108;
const MINT_RECIPIENT: u32 = HEADER + 36;
const HOOK_DATA: u32 = HEADER + 228;
/// Length of a `W...` strkey.
const MUXED_CONTRACT_STRKEY: u32 = 69;

fn bytes32(message: &Bytes, at: u32) -> Option<BytesN<32>> {
    message.slice(at..at + 32).try_into().ok()
}

/// Reads the credited account from the message. Circle's attestation is checked
/// later by the transmitter; nothing is credited if that fails.
pub fn recipient_account(env: &Env, message: &Bytes) -> Result<u64, Error> {
    if message.len() != HOOK_DATA + MUXED_CONTRACT_STRKEY || message.get(HOOK_DATA) != Some(b'W') {
        return Err(Error::BadCctpMessage);
    }
    let this = env.current_contract_address();
    let Some(AddressPayload::ContractIdHash(own_id)) = this.to_payload() else {
        return Err(Error::BadCctpMessage);
    };
    if bytes32(message, DESTINATION_CALLER).as_ref() != Some(&own_id)
        || bytes32(message, MINT_RECIPIENT).as_ref() != Some(&own_id)
    {
        return Err(Error::BadCctpMessage);
    }
    let target = MuxedAddress::from_string_bytes(&message.slice(HOOK_DATA..));
    if target.address() != this {
        return Err(Error::BadCctpMessage);
    }
    target.id().ok_or(Error::BadCctpMessage)
}
