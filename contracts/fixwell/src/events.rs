use soroban_sdk::{contractevent, Address, BytesN};

use crate::types::{Currency, Side, Status};

#[contractevent]
pub struct Registered {
    #[topic]
    pub account: u64,
    pub owner: Address,
}

#[contractevent]
pub struct KeyRotated {
    #[topic]
    pub account: u64,
}

#[contractevent]
pub struct Deposited {
    #[topic]
    pub account: u64,
    pub currency: Currency,
    pub amount: i128,
}

#[contractevent]
pub struct TransferCredited {
    #[topic]
    pub account: u64,
    #[topic]
    pub transfer: BytesN<32>,
    pub currency: Currency,
    pub amount: i128,
}

#[contractevent]
pub struct CctpDeposited {
    #[topic]
    pub account: u64,
    pub amount: i128,
}

#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub account: u64,
    pub currency: Currency,
    pub amount: i128,
}

/// Emitted on every status change of a forward.
#[contractevent]
pub struct ForwardStatus {
    #[topic]
    pub id: u64,
    pub status: Status,
}

#[contractevent]
pub struct MarginCalled {
    #[topic]
    pub id: u64,
    pub side: Side,
    pub amount: i128,
    pub deadline: u64,
}

#[contractevent]
pub struct MarginAdded {
    #[topic]
    pub id: u64,
    pub side: Side,
    pub amount: i128,
}

#[contractevent]
pub struct Fixed {
    #[topic]
    pub id: u64,
    pub rate: i128,
    pub as_of: u64,
}

#[contractevent]
pub struct Delivered {
    #[topic]
    pub id: u64,
    pub account: u64,
    pub side: Side,
}

/// USDC margin paid from one side to the other at close-out or liquidation.
#[contractevent]
pub struct MarginPaid {
    #[topic]
    pub id: u64,
    pub to: Side,
    pub amount: i128,
}
