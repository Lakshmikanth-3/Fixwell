use soroban_sdk::testutils::{Address as _, IssuerFlags};
use soroban_sdk::Bytes;

use super::mocks::{cctp_message, muxed_contract, MockTransmitter};
use super::*;
use crate::Error;

#[test]
fn deposits_go_to_the_account_in_the_muxed_address() {
    let w = World::new();
    let payer = Address::generate(&w.env);
    w.mint(&w.usdc, &payer, 50 * ONE);
    w.fixwell
        .deposit(&payer, &w.usdc, &w.muxed(w.bob.id), &(50 * ONE));
    assert_eq!(w.usdc_of(&w.bob), 10_050 * ONE);
    w.assert_solvent();
}

#[test]
fn deposits_to_a_wrong_address_are_refused() {
    let w = World::new();
    let from = &w.alice.owner;
    let plain: MuxedAddress = (&w.fixwell.address).into();
    let foreign = muxed_contract(&w.env, &w.usdc, w.alice.id);
    for to in [plain, foreign] {
        assert_eq!(
            w.fixwell.try_deposit(from, &w.usdc, &to, &ONE),
            Err(Ok(Error::BadDepositAddress))
        );
    }
    assert_eq!(
        w.fixwell.try_deposit(from, &w.usdc, &w.muxed(99), &ONE),
        Err(Ok(Error::UnknownAccount))
    );
    let other = Address::generate(&w.env);
    assert_eq!(
        w.fixwell
            .try_deposit(from, &other, &w.muxed(w.alice.id), &ONE),
        Err(Ok(Error::UnsupportedToken))
    );
    assert_eq!(
        w.fixwell
            .try_deposit(from, &w.usdc, &w.muxed(w.alice.id), &-1),
        Err(Ok(Error::BadAmount))
    );
}

#[test]
fn a_plain_transfer_is_credited_once_and_never_beyond_what_arrived() {
    let w = World::new();
    let payer = Address::generate(&w.env);
    w.mint(&w.usdc, &payer, 100 * ONE);
    TokenClient::new(&w.env, &w.usdc).transfer(&payer, &w.muxed(w.alice.id), &(100 * ONE));
    assert_eq!(w.fixwell.unattributed(&w.usdc), 100 * ONE);

    let first = BytesN::from_array(&w.env, &[1; 32]);
    let second = BytesN::from_array(&w.env, &[2; 32]);
    let credit = |amount: i128, id: &BytesN<32>| {
        w.fixwell
            .try_credit_transfer(&w.alice.id, &w.usdc, &amount, id)
    };
    assert_eq!(
        credit(100 * ONE + 1, &first),
        Err(Ok(Error::ExceedsUnattributed))
    );
    assert_eq!(credit(60 * ONE, &first), Ok(Ok(())));
    assert_eq!(w.env.auths()[0].0, w.attributor);
    assert_eq!(
        credit(40 * ONE, &first),
        Err(Ok(Error::TransferAlreadyCredited))
    );
    assert_eq!(credit(40 * ONE, &second), Ok(Ok(())));
    assert_eq!(w.usdc_of(&w.alice), 10_100 * ONE);
    w.assert_solvent();
}

#[test]
fn withdrawal_needs_both_signatures_and_free_balance() {
    let w = World::new();
    let to: MuxedAddress = (&w.alice.owner).into();
    let too_much = 10_001 * ONE;
    let sig = w.withdraw_sig(&w.alice, &w.usdc, &to, too_much);
    assert_eq!(
        w.fixwell
            .try_withdraw(&w.alice.id, &w.usdc, &to, &too_much, &sig),
        Err(Ok(Error::InsufficientBalance))
    );

    let sig = w.withdraw_sig(&w.alice, &w.usdc, &to, ONE);
    // A signature over one amount does not cover another.
    assert!(w
        .fixwell
        .try_withdraw(&w.alice.id, &w.usdc, &to, &(2 * ONE), &sig)
        .is_err());
    w.fixwell.withdraw(&w.alice.id, &w.usdc, &to, &ONE, &sig);
    assert_eq!(w.env.auths()[0].0, w.alice.owner);
    assert_eq!(
        TokenClient::new(&w.env, &w.usdc).balance(&w.alice.owner),
        ONE
    );
    w.assert_solvent();

    let own = w.muxed(w.alice.id);
    let sig = w.withdraw_sig(&w.alice, &w.usdc, &own, ONE);
    assert_eq!(
        w.fixwell
            .try_withdraw(&w.alice.id, &w.usdc, &own, &ONE, &sig),
        Err(Ok(Error::BadDepositAddress))
    );
}

/// A contract whose transmitter is the mock, which can mint its USDC.
fn cctp_world() -> (World, FixwellClient<'static>, u64) {
    let w = World::new();
    let mut config = w.fixwell.config();
    let transmitter = w.env.register(MockTransmitter, (w.usdc.clone(),));
    config.cctp_transmitter = transmitter.clone();
    let fixwell = FixwellClient::new(&w.env, &w.env.register(Fixwell, (config,)));
    let carol = World::party(&w.env, &fixwell, 3);
    // Only the transmitter itself may mint, so authorization is not mocked.
    StellarAssetClient::new(&w.env, &w.usdc).set_admin(&transmitter);
    w.env.set_auths(&[]);
    (w, fixwell, carol.id)
}

fn hook(w: &World, contract: &Address, id: u64) -> Bytes {
    muxed_contract(&w.env, contract, id).to_strkey().to_bytes()
}

#[test]
fn a_cctp_message_credits_the_account_in_its_hook() {
    let (w, fixwell, carol) = cctp_world();
    let this = &fixwell.address;
    let hook = hook(&w, this, carol);
    let message = cctp_message(&w.env, this, this, 25_000_000, &hook);
    let proof = Bytes::from_slice(&w.env, &[1]);
    assert_eq!(fixwell.deposit_cctp(&message, &proof), 25 * ONE);
    assert_eq!(fixwell.balance(&carol).usdc, 25 * ONE);
    assert_eq!(fixwell.owed().usdc, 25 * ONE);
}

#[test]
fn cctp_messages_meant_for_others_are_refused() {
    let (w, fixwell, carol) = cctp_world();
    let this = &fixwell.address;
    let other = &w.fixwell.address;
    let good = hook(&w, this, carol);
    let proof = Bytes::from_slice(&w.env, &[1]);
    let bad = [
        cctp_message(&w.env, other, this, 1_000_000, &good),
        cctp_message(&w.env, this, other, 1_000_000, &good),
        cctp_message(&w.env, this, this, 1_000_000, &hook(&w, other, carol)),
        cctp_message(&w.env, this, this, 1_000_000, &Bytes::new(&w.env)),
        Bytes::new(&w.env),
    ];
    for message in bad {
        assert_eq!(
            fixwell.try_deposit_cctp(&message, &proof),
            Err(Ok(Error::BadCctpMessage))
        );
    }
    let unknown = cctp_message(&w.env, this, this, 1_000_000, &hook(&w, this, 77));
    assert_eq!(
        fixwell.try_deposit_cctp(&unknown, &proof),
        Err(Ok(Error::UnknownAccount))
    );
    let message = cctp_message(&w.env, this, this, 1_000_000, &good);
    assert_eq!(
        fixwell.try_deposit_cctp(&message, &Bytes::new(&w.env)),
        Err(Ok(Error::CctpMintFailed))
    );
}

#[test]
fn deployment_checks_the_assets_and_the_parameters() {
    let w = World::new();
    let deploy = |change: fn(&mut Config, &World)| {
        let mut config = w.fixwell.config();
        change(&mut config, &w);
        let env = w.env.clone();
        std::panic::catch_unwind(std::panic::AssertUnwindSafe(move || {
            env.register(Fixwell, (config,));
        }))
        .is_ok()
    };
    assert!(deploy(|_, _| ()));
    // An impostor token: right interface, wrong issuer.
    assert!(!deploy(
        |c, _| c.usdc_name = String::from_str(c.usdc_name.env(), "USDC:X")
    ));
    // Not a Stellar Asset Contract at all.
    assert!(!deploy(|c, w| c.eurc = w.fx.address.clone()));
    assert!(!deploy(|c, _| c.eurc = c.usdc.clone()));
    assert!(!deploy(|c, _| c.guard.min_feeds = 1));
    assert!(!deploy(|c, _| c.guard.min_feeds = 4));
    assert!(!deploy(|c, _| c.maintenance_margin_bps = 500));
    assert!(!deploy(|c, _| c.fix_window = 7_200));
}

#[test]
fn no_new_forwards_while_an_issuer_has_frozen_the_contract() {
    let w = World::new();
    let env = &w.env;
    let sac = env.register_stellar_asset_contract_v2(Address::generate(env));
    sac.issuer().set_flag(IssuerFlags::RevocableFlag);
    let mut config = w.fixwell.config();
    config.eurc = sac.address();
    config.eurc_name = TokenClient::new(env, &config.eurc).name();
    let fixwell = FixwellClient::new(env, &env.register(Fixwell, (config.clone(),)));
    let admin = StellarAssetClient::new(env, &config.eurc);
    admin.mint(&fixwell.address, &ONE);
    admin.set_authorized(&fixwell.address, &false);

    let carol = World::party(env, &fixwell, 3);
    let terms = w.terms();
    let args = w.args2(carol.id, terms.clone());
    let message = env.as_contract(&fixwell.address, || {
        pq::message(env, "open", carol.id, 0, args)
    });
    let bytes: std::vec::Vec<u8> = message.iter().collect();
    let sig = carol.key.try_sign(&bytes, pq::CONTEXT).unwrap();
    assert_eq!(
        fixwell.try_open(&carol.id, &terms, &BytesN::from_array(env, &sig)),
        Err(Ok(Error::AssetFrozen))
    );
}
