extern crate std;

mod close_out;
mod funds;
mod guard;
mod invariants;
mod lifecycle;
mod margin;
mod mocks;

use fips204::ml_dsa_44;
use fips204::traits::{KeyGen, SerDes, Signer};
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::token::{StellarAssetClient, TokenClient};
use soroban_sdk::{
    symbol_short, vec, Address, BytesN, Env, IntoVal, MuxedAddress, String, Symbol, Val, Vec,
};

use crate::types::*;
use crate::{pq, Fixwell, FixwellClient};
use mocks::{MockChainlink, MockChainlinkClient, MockSep40, MockSep40Client};

pub const ONE: i128 = 10_000_000;
pub const START: u64 = 1_800_000_000;
pub const HOUR: u64 = 3_600;
pub const FIX_DELAY: u64 = 60;
pub const FIX_WINDOW: u64 = 1_800;
pub const CURE: u64 = 600;
/// 1.0700 USDC per EURC.
pub const RATE: i128 = 10_700_000;

pub struct Party {
    pub id: u64,
    pub owner: Address,
    pub public: BytesN<1312>,
    key: ml_dsa_44::PrivateKey,
}

pub struct World {
    pub env: Env,
    pub fixwell: FixwellClient<'static>,
    pub usdc: Address,
    pub eurc: Address,
    pub fx: MockSep40Client<'static>,
    pub cross: MockSep40Client<'static>,
    pub link: MockChainlinkClient<'static>,
    pub attributor: Address,
    pub alice: Party,
    pub bob: Party,
}

pub fn keypair(env: &Env, seed: u8) -> (BytesN<1312>, ml_dsa_44::PrivateKey) {
    let (public, secret) = ml_dsa_44::KG::keygen_from_seed(&[seed; 32]);
    (BytesN::from_array(env, &public.into_bytes()), secret)
}

pub fn eur() -> Asset {
    Asset::Other(symbol_short!("EUR"))
}
pub fn eurc_asset() -> Asset {
    Asset::Other(symbol_short!("EURC"))
}
pub fn usdc_asset() -> Asset {
    Asset::Other(symbol_short!("USDC"))
}

pub fn base_config(
    env: &Env,
    usdc: &Address,
    eurc: &Address,
    fx: &Address,
    cross: &Address,
    link: &Address,
) -> Config {
    let name = |t: &Address| -> String { TokenClient::new(env, t).name() };
    Config {
        usdc: usdc.clone(),
        eurc: eurc.clone(),
        usdc_name: name(usdc),
        eurc_name: name(eurc),
        cctp_transmitter: Address::generate(env),
        attributor: Address::generate(env),
        guard: Guard {
            sources: vec![
                env,
                Source {
                    name: symbol_short!("refl_fx"),
                    provider: symbol_short!("reflector"),
                    feed: Feed::Sep40(Sep40Feed {
                        contract: fx.clone(),
                        pair: vec![env, eur()],
                    }),
                    max_age: 900,
                },
                Source {
                    name: symbol_short!("refl_cex"),
                    provider: symbol_short!("reflector"),
                    feed: Feed::Sep40(Sep40Feed {
                        contract: cross.clone(),
                        pair: vec![env, eurc_asset(), usdc_asset()],
                    }),
                    max_age: 900,
                },
                Source {
                    name: symbol_short!("link"),
                    provider: symbol_short!("chainlink"),
                    feed: Feed::Chainlink(ChainlinkFeed {
                        proxy: link.clone(),
                        pair: vec![env, BytesN::from_array(env, &[1; 32])],
                    }),
                    max_age: 93_600,
                },
            ],
            min_feeds: 2,
            min_providers: 2,
            max_deviation_bps: 100,
        },
        initial_margin_bps: 500,
        maintenance_margin_bps: 300,
        default_penalty_bps: 100,
        cure_period: CURE,
        fix_delay: FIX_DELAY,
        fix_window: FIX_WINDOW,
    }
}

impl World {
    /// Two registered accounts with 10,000 USDC and 10,000 EURC each, and all
    /// three feeds at `RATE`.
    pub fn new() -> World {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(START);
        // Contract budgets are measured on testnet, not here.
        env.cost_estimate().budget().reset_unlimited();

        let usdc = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        let eurc = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        let fx = env.register(MockSep40, (14u32,));
        let cross = env.register(MockSep40, (14u32,));
        let link = env.register(MockChainlink, ());
        let config = base_config(&env, &usdc, &eurc, &fx, &cross, &link);
        let attributor = config.attributor.clone();
        let fixwell = FixwellClient::new(&env, &env.register(Fixwell, (config,)));

        let alice = Self::party(&env, &fixwell, 1);
        let bob = Self::party(&env, &fixwell, 2);
        let world = World {
            fx: MockSep40Client::new(&env, &fx),
            cross: MockSep40Client::new(&env, &cross),
            link: MockChainlinkClient::new(&env, &link),
            fixwell,
            usdc,
            eurc,
            attributor,
            alice,
            bob,
            env,
        };
        world.cross.set(&usdc_asset(), &100_000_000_000_000, &START);
        world.set_rate(RATE);
        for p in [&world.alice, &world.bob] {
            for token in [&world.usdc, &world.eurc] {
                world.mint(token, &p.owner, 10_000 * ONE);
                world
                    .fixwell
                    .deposit(&p.owner, token, &world.muxed(p.id), &(10_000 * ONE));
            }
        }
        world
    }

    pub fn party(env: &Env, fixwell: &FixwellClient, seed: u8) -> Party {
        let owner = Address::generate(env);
        let (public, key) = keypair(env, seed);
        let id = fixwell.register(&owner, &public);
        Party {
            id,
            owner,
            public,
            key,
        }
    }

    pub fn mint(&self, token: &Address, to: &Address, amount: i128) {
        StellarAssetClient::new(&self.env, token).mint(to, &amount);
    }

    pub fn muxed(&self, id: u64) -> MuxedAddress {
        mocks::muxed_contract(&self.env, &self.fixwell.address, id)
    }

    pub fn now(&self) -> u64 {
        self.env.ledger().timestamp()
    }

    /// Publishes `rate` (7 decimals) on all three feeds at the current time.
    pub fn set_rate(&self, rate: i128) {
        let now = self.now();
        self.fx.set(&eur(), &(rate * ONE), &now);
        self.cross.set(&eurc_asset(), &(rate * ONE), &now);
        self.cross.set(&usdc_asset(), &100_000_000_000_000, &now);
        self.link.set(&(rate * 100_000_000_000), &now);
    }

    pub fn advance_to(&self, time: u64) {
        self.env.ledger().with_mut(|l| {
            l.timestamp = time;
            l.sequence_number += 1;
        });
    }

    pub fn sign_at(&self, p: &Party, nonce: u64, action: &str, args: Vec<Val>) -> PqProof {
        let message = self.env.as_contract(&self.fixwell.address, || {
            pq::message(&self.env, action, p.id, nonce, args)
        });
        let bytes: std::vec::Vec<u8> = message.iter().collect();
        let sig = p.key.try_sign(&bytes, pq::CONTEXT).unwrap();
        PqProof {
            key: p.public.clone(),
            sig: BytesN::from_array(&self.env, &sig),
        }
    }

    /// Signs with the account's current nonce.
    pub fn sign(&self, p: &Party, action: &str, args: Vec<Val>) -> PqProof {
        self.sign_at(p, self.fixwell.account(&p.id).nonce, action, args)
    }

    pub fn args2<A: IntoVal<Env, Val>, B: IntoVal<Env, Val>>(&self, a: A, b: B) -> Vec<Val> {
        vec![&self.env, a.into_val(&self.env), b.into_val(&self.env)]
    }

    /// Alice buys 1,000 EURC at `RATE`, fixing in a day.
    pub fn terms(&self) -> Terms {
        let fixing_time = self.now() + 24 * HOUR;
        Terms {
            maker_side: Side::Buyer,
            notional: 1_000 * ONE,
            rate: RATE,
            offer_expiry: self.now() + HOUR,
            fixing_time,
            deliver_by: fixing_time + FIX_WINDOW + HOUR,
            taker: None,
        }
    }

    pub fn open(&self, p: &Party, terms: &Terms) -> u64 {
        let sig = self.sign(p, "open", self.args2(p.id, terms.clone()));
        self.fixwell.open(&p.id, terms, &sig)
    }

    pub fn accept_sig(&self, p: &Party, id: u64, terms: &Terms) -> PqProof {
        let env = &self.env;
        let args = vec![
            env,
            p.id.into_val(env),
            id.into_val(env),
            terms.into_val(env),
        ];
        self.sign(p, "accept", args)
    }

    pub fn accept(&self, p: &Party, id: u64, terms: &Terms) {
        let sig = self.accept_sig(p, id, terms);
        self.fixwell.accept(&p.id, &id, terms, &sig);
    }

    /// An active forward, Alice buying from Bob.
    pub fn trade(&self) -> (u64, Terms) {
        let terms = self.terms();
        let id = self.open(&self.alice, &terms);
        self.accept(&self.bob, id, &terms);
        (id, terms)
    }

    /// Fixes forward `id` at `rate`.
    pub fn fix_at(&self, id: u64, terms: &Terms, rate: i128) -> Fixing {
        self.advance_to(terms.fixing_time);
        self.set_rate(rate);
        self.advance_to(terms.fixing_time + FIX_DELAY);
        self.fixwell.fix(&id)
    }

    pub fn deliver_sig(&self, p: &Party, id: u64, rate: i128) -> PqProof {
        let env = &self.env;
        let args = vec![
            env,
            p.id.into_val(env),
            id.into_val(env),
            rate.into_val(env),
        ];
        self.sign_at(p, 0, "deliver", args)
    }

    pub fn deliver(&self, p: &Party, id: u64, rate: i128) -> Status {
        let sig = self.deliver_sig(p, id, rate);
        self.fixwell.deliver(&p.id, &id, &rate, &sig)
    }

    pub fn top_up(&self, p: &Party, id: u64, amount: i128) {
        let env = &self.env;
        let args = vec![
            env,
            p.id.into_val(env),
            id.into_val(env),
            amount.into_val(env),
        ];
        let sig = self.sign(p, "top_up", args);
        self.fixwell.top_up(&p.id, &id, &amount, &sig);
    }

    pub fn withdraw_sig(
        &self,
        p: &Party,
        token: &Address,
        to: &MuxedAddress,
        amount: i128,
    ) -> PqProof {
        let env = &self.env;
        let args = vec![
            env,
            p.id.into_val(env),
            token.into_val(env),
            to.into_val(env),
            amount.into_val(env),
        ];
        self.sign(p, "withdraw", args)
    }

    pub fn usdc_of(&self, p: &Party) -> i128 {
        self.fixwell.balance(&p.id).usdc
    }

    pub fn eurc_of(&self, p: &Party) -> i128 {
        self.fixwell.balance(&p.id).eurc
    }

    /// Everything held equals everything owed, and everything owed is exactly
    /// the free balances plus locked margins plus escrowed deliveries.
    pub fn assert_solvent(&self) {
        let f = &self.fixwell;
        let mut total = Balance::default();
        for p in [&self.alice, &self.bob] {
            let b = f.balance(&p.id);
            assert!(b.usdc >= 0 && b.eurc >= 0);
            total.usdc += b.usdc;
            total.eurc += b.eurc;
        }
        for id in 1..=f.forward_count() {
            let fwd = f.forward(&id);
            if !matches!(fwd.status, Status::Offered | Status::Active | Status::Fixed) {
                continue;
            }
            for leg in [&fwd.buyer, &fwd.seller] {
                total.usdc += leg.margin;
            }
            if fwd.buyer.delivered {
                total.usdc += fwd.usdc_amount;
            }
            if fwd.seller.delivered {
                total.eurc += fwd.terms.notional;
            }
        }
        assert_eq!(total, f.owed());
        assert_eq!(f.unattributed(&self.usdc), 0);
        assert_eq!(f.unattributed(&self.eurc), 0);
    }
}

pub fn status_of(price: &Price, name: &str) -> QuoteStatus {
    let name = Symbol::new(price.quotes.env(), name);
    price.quotes.iter().find(|q| q.name == name).unwrap().status
}
