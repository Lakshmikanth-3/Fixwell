use soroban_sdk::contracterror;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    // Configuration
    BadConfig = 1,
    AssetMismatch = 2,
    // Accounts and funds
    UnknownAccount = 10,
    AlreadyRegistered = 11,
    BadAmount = 12,
    UnsupportedToken = 13,
    InsufficientBalance = 14,
    BadDepositAddress = 15,
    TransferAlreadyCredited = 16,
    ExceedsUnattributed = 17,
    AssetFrozen = 18,
    WrongPqKey = 19,
    // Forwards
    UnknownForward = 30,
    BadTerms = 31,
    WrongStatus = 32,
    NotParty = 33,
    OfferExpired = 34,
    TermsChanged = 35,
    TooEarly = 36,
    TooLate = 37,
    AlreadyDelivered = 38,
    FixingMismatch = 39,
    // Margin
    NotLiquidatable = 50,
    // Price guard
    NotEnoughFeeds = 60,
    NotEnoughProviders = 61,
    // CCTP
    BadCctpMessage = 70,
    CctpMintFailed = 71,
    // Arithmetic
    Overflow = 90,
}
