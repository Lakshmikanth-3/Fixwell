use soroban_sdk::{contracttype, Address, BytesN, String, Symbol, Vec};

/// Rates are USDC per 1 EURC with 7 decimals, the same precision as both tokens.
pub const RATE_SCALE: i128 = 10_000_000;
pub const BPS: i128 = 10_000;

/// SEP-40 asset identifier.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

/// A SEP-40 feed (Reflector, RedStone). `pair` is `[base]`, or `[base, quote]`
/// to use the cross of two assets that the feed prices in the same unit.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sep40Feed {
    pub contract: Address,
    pub pair: Vec<Asset>,
}

/// A feed behind the Chainlink Data Feeds proxy. `pair` works the same way.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ChainlinkFeed {
    pub proxy: Address,
    pub pair: Vec<BytesN<32>>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Feed {
    Sep40(Sep40Feed),
    Chainlink(ChainlinkFeed),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Source {
    pub name: Symbol,
    /// Who operates the feed. Two feeds from one operator count once.
    pub provider: Symbol,
    pub feed: Feed,
    /// Oldest acceptable print, in seconds before the pricing moment.
    pub max_age: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Guard {
    pub sources: Vec<Source>,
    pub min_feeds: u32,
    pub min_providers: u32,
    /// Feeds further than this from the median are dropped.
    pub max_deviation_bps: u32,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum QuoteStatus {
    Used = 0,
    Missing = 1,
    Stale = 2,
    Deviating = 3,
}

/// What one source said, kept on chain with the fixing.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Quote {
    pub name: Symbol,
    pub provider: Symbol,
    pub rate: i128,
    pub timestamp: u64,
    pub status: QuoteStatus,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Price {
    /// The moment being priced (not the moment of the call).
    pub as_of: u64,
    pub rate: i128,
    pub quotes: Vec<Quote>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Fixing {
    pub price: Price,
    /// Ledger that recorded the fixing. Its header carries the close time in
    /// milliseconds (CAP-88); contracts only see whole seconds.
    pub ledger: u32,
    pub recorded_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Config {
    pub usdc: Address,
    pub eurc: Address,
    /// Expected SAC names, `CODE:ISSUER`, checked at deployment.
    pub usdc_name: String,
    pub eurc_name: String,
    /// Circle CCTP v2 MessageTransmitter.
    pub cctp_transmitter: Address,
    /// May attribute plain transfers to a muxed deposit address. Can only
    /// hand out tokens the contract holds and owes to nobody.
    pub attributor: Address,
    pub guard: Guard,
    pub initial_margin_bps: u32,
    pub maintenance_margin_bps: u32,
    /// Extra owed by a side that fails to deliver, capped by its margin.
    pub default_penalty_bps: u32,
    /// Time to answer a margin call.
    pub cure_period: u64,
    /// Wait after the fixing time so that feeds have published that moment.
    pub fix_delay: u64,
    /// How long after the fixing time a fixing can still be recorded.
    pub fix_window: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Account {
    pub owner: Address,
    /// SHA-256 of the ML-DSA-44 public key. The 1,312 byte key itself travels
    /// with each signature, which is much cheaper than paying rent for it.
    pub pq_key_hash: BytesN<32>,
    /// Next nonce an ML-DSA signature must use.
    pub nonce: u64,
}

/// An ML-DSA-44 signature with the public key it belongs to.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PqProof {
    pub key: BytesN<1312>,
    pub sig: BytesN<2420>,
}

#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Balance {
    pub usdc: i128,
    pub eurc: i128,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Currency {
    Usdc = 0,
    Eurc = 1,
}

/// Buyer pays USDC and receives EURC. Seller does the reverse.
#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Side {
    Buyer = 0,
    Seller = 1,
}

impl Side {
    pub fn other(self) -> Side {
        match self {
            Side::Buyer => Side::Seller,
            Side::Seller => Side::Buyer,
        }
    }
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Terms {
    pub maker_side: Side,
    /// EURC amount, 7 decimals.
    pub notional: i128,
    /// USDC per EURC, 7 decimals.
    pub rate: i128,
    pub offer_expiry: u64,
    pub fixing_time: u64,
    pub deliver_by: u64,
    /// Restricts the offer to one account.
    pub taker: Option<u64>,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Status {
    Offered = 0,
    Cancelled = 1,
    Active = 2,
    Fixed = 3,
    /// Both sides delivered and the currencies were exchanged.
    Settled = 4,
    /// Delivery deadline passed without a full exchange; margin paid out.
    ClosedOut = 5,
    Liquidated = 6,
}

/// One side of a forward. Vacant (account 0) until somebody accepts the offer.
#[contracttype]
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Leg {
    pub account: u64,
    /// USDC margin locked for this side.
    pub margin: i128,
    pub delivered: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MarginCall {
    pub side: Side,
    pub amount: i128,
    pub deadline: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Forward {
    pub terms: Terms,
    pub status: Status,
    /// USDC leg: notional * rate.
    pub usdc_amount: i128,
    pub buyer: Leg,
    pub seller: Leg,
    /// Empty, or the one open margin call. (Contract types cannot hold an
    /// `Option` of another contract type.)
    pub margin_call: Vec<MarginCall>,
    /// Empty, or the recorded fixing.
    pub fixing: Vec<Fixing>,
}
