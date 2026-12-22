<p align="center">
  <img src="docs/banner.png" alt="Fixwell: lock a USDC/EURC rate today, swap both currencies on a future date" width="100%">
</p>

<p align="center">
  <a href="https://fixwell-fx.vercel.app"><b>Live app</b></a> ·
  <a href="https://youtu.be/fwAnMjiB0-M"><b>Demo video</b></a> ·
  <a href="https://stellar.expert/explorer/testnet/contract/CDXODYQQYYIWUYPYFVN4GYB6DWAXFR5S5FAIYSVYRF5LTO4VC2ML4L6I"><b>Contract on testnet</b></a> ·
  <a href="#how-to-run"><b>How to run</b></a> ·
  <a href="#proof-on-testnet"><b>Proof</b></a>
</p>

# Fixwell

A deliverable USDC/EURC FX forward on Stellar. Two companies lock an exchange rate today; on the
agreed date the contract fixes the market rate from several price feeds, and both currencies change
hands in one transaction, or not at all.

Built for Stellar Hacks: Full Orbit. It runs on Stellar testnet, has not been audited, and must not
hold real money.

## Demo video

[![Fixwell demo video: the problem, the solution and a live trade on Stellar testnet](https://img.youtube.com/vi/fwAnMjiB0-M/maxresdefault.jpg)](https://youtu.be/fwAnMjiB0-M)

Six minutes: the problem and the solution in 3D, why Fixwell, then a real trade on the live app
(offer, accept, fixing, both deliveries, settlement and its proof page), the use cases, the
architecture and the working flow. **Watch: https://youtu.be/fwAnMjiB0-M**

## The problem

An importer that owes €100,000 in a month does not know today what that will cost in dollars. If the
euro rises 3% meanwhile, the same invoice costs about $3,200 more. Exporters have the mirror problem
with euros they will receive.

Banks sell protection against this, a forward contract, but mostly to large clients, with credit
lines, paperwork and a spread the client cannot see. Small companies that already hold USDC or EURC
on Stellar have nothing comparable on chain: they can swap today, but not agree today on a swap for
later.

## The solution

Fixwell is that agreement as a contract, with nobody in the middle.

| A business needs                   | Fixwell does                                                                                  |
| ---------------------------------- | --------------------------------------------------------------------------------------------- |
| A rate it knows today              | Two parties sign the amount, rate and date. Each posts 5% margin in USDC.                     |
| Protection if the other side quits | Margin calls while the rate moves; a missed delivery pays the loss plus a 1% penalty.         |
| A fair price on the day            | The median of independent feeds as of the fixing time, with stale and outlying feeds dropped. |
| No settlement risk                 | The second delivery swaps USDC and EURC in one transaction, or nothing moves.                 |
| Safety beyond a wallet key         | Delivery and withdrawal also need a post-quantum ML-DSA signature (Protocol 30).              |
| Records for accounting             | A public proof page per trade, a CSV export and calendar reminders.                           |

## Who it is for

- **Importers** that hold USDC and pay suppliers in euros: they lock what the bill will cost.
- **Exporters** that will receive euros and need dollars: they lock what those euros will be worth.
- **Trading desks** that quote both sides and earn the spread, with margin protecting them.

All three already hold stablecoins on Stellar; Fixwell lets them agree today on a swap for later,
without a bank credit line.

<table>
  <tr>
    <td><img src="docs/screenshots/landing.webp" alt="Landing page with the live rate"></td>
    <td><img src="docs/screenshots/proof.webp" alt="Proof page of a settled forward"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/refusal-room.webp" alt="Refusal room: attacks refused by the live contract"></td>
    <td><img src="docs/screenshots/safety.webp" alt="Safety page linking promises to tests"></td>
  </tr>
</table>

## How to run

**Live app: https://fixwell-fx.vercel.app** (testnet). Choose **Try it with two demo companies**.

To run it yourself, you need [Node.js](https://nodejs.org) 22.12 or newer (it runs the TypeScript scripts directly). Nothing else: the contract is already
deployed, and every command creates its own funded testnet accounts. No environment variables are
needed.

Built and tested on Protocol 30 "Bell" with soroban-sdk 30.1.0, Stellar JavaScript SDK 17.4.0 and
Rust 1.95 (pinned in `rust-toolchain.toml`).

```bash
git clone https://github.com/Lakshmikanth-3/Fixwell.git
cd Fixwell
npm install
npm run demo   # one forward from offer to settlement, about 4 minutes
npm run app    # the web app, on http://localhost:5173
```

`npm run demo` is the one command that shows the whole product: it prints a link to every
transaction it sends, so you can check each step on the explorer.

In the app, choose **Try it with two demo companies**. You get an importer and an exporter and play
both sides, switching at the top left. The dashboard shows which step you are on. **Reset demo**
forgets the two companies in this browser, and **Download CSV** on My trades exports your
forwards with links to their proof pages. While demo companies are active, the header shows the
connected demo account; to use your own wallet instead, press **Reset demo**, then **Connect
wallet**.

Also in the app:

- A calculator on the landing page shows what a moving euro does to a bill, with and without a
  locked rate.
- Demo companies record the fixing on their own once it is due. A wallet user presses the button,
  or the keeper does it.
- Each open forward has **Add to calendar** (an `.ics` file with the fixing and the delivery
  deadline) and **Notify me** (browser notifications while the tab is open). There are no e-mail
  alerts: that would need a server and an e-mail account.
- The proof page of a fixed forward shows what the lock made for each side against the fixing rate.
- The **Safety** page lists what the contract promises, each linked to the tests that check it.

The **Refusal room** page runs eight attacks against the deployed contract, such as a withdrawal
with a stolen wallet, and one honest call. They are dry runs on the live contract: they send nothing, and the answers
come from the contract. The **Proof** page lists the contracts, every forward, and what the contract
holds against what it owes.

| Command                | What it shows on testnet                                                  |
| ---------------------- | ------------------------------------------------------------------------- |
| `npm run demo`         | Open, accept, fix, deliver both sides, withdraw                           |
| `npm run demo:default` | The seller never delivers and is closed out (about 14 minutes)            |
| `npm run demo:margin`  | A margin call that is cured, and a liquidation (about 1 minute)           |
| `npm run cctp`         | USDC burned on Arc testnet arrives in a Fixwell account (about 2 minutes) |
| `npm run feeds`        | Current quotes on testnet, and from the feeds available on mainnet        |
| `npm run keeper`       | Records due fixings, marks, liquidates and closes out                     |

Two optional environment variables:

- `KEEPER_SECRET`: the Stellar key that pays the keeper's fees. Without it, a new testnet account is
  used.
- `MAINNET_RPC_URL`: the RPC that `npm run feeds` reads mainnet from. The default is a public one.

### Tests

```bash
npm test               # TypeScript client
npm run typecheck
npm run test:contract  # contract, needs Rust
```

The 51 contract tests include one that runs random sequences of actions, and checks that the contract
always holds at least what it owes.

To rebuild the contract, install the Stellar CLI 30 and the Rust target `wasm32v1-none`, then run
`stellar contract build`. `npm run deploy:testnet` deploys your own copy, and creates the keys it
needs in `.env.deploy`, which git ignores.

## Project structure

```text
Fixwell/
├── contracts/fixwell/        Soroban contract (Rust)
│   └── src/
│       ├── lib.rs            entry points: accounts, offers, fixing, delivery, withdrawals
│       ├── forwards.rs       forward lifecycle, margin, close-out
│       ├── oracle.rs         price guard: median of fresh feeds as of a moment
│       ├── pq.rs             ML-DSA signature checks (Protocol 30)
│       ├── cctp.rs           Circle CCTP deposits
│       ├── math.rs, storage.rs, types.rs, events.rs, error.rs
│       └── test/             51 tests: lifecycle, margin, close-out, guard, funds, invariants
├── packages/client/          TypeScript client shared by the app and the scripts
│   ├── src/                  calls, ML-DSA signing, muxed addresses, CCTP, ledger checks
│   └── test/                 client tests
├── app/                      React + Vite web app (deployed at fixwell-fx.vercel.app)
│   ├── src/                  pages: Landing, Dashboard, Offers, My trades, Proof, Refusal room, Safety
│   └── public/               logo and coin images
├── scripts/                  demo, demo-margin, keeper, cctp, feeds, deploy
├── deployments/testnet.json  deployed contract and token addresses
├── docs/                     banner and screenshots for this README
├── .github/workflows/        CI (tests, type check, build) and the keeper (every 5 min)
├── AGENTS.md                 short run guide for judges and coding agents
└── README.md
```

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser: React app"]
    UI["Pages: Dashboard, Offers,<br/>My trades, Proof, Refusal room, Safety"]
    PQ["ML-DSA key<br/>(stays in the browser)"]
  end
  subgraph Client["packages/client (TypeScript)"]
    C["Calls, signatures,<br/>deposit addresses, CCTP"]
  end
  subgraph Stellar["Stellar testnet"]
    F["Fixwell contract<br/>(Soroban, no admin)"]
    USDC["USDC<br/>(Circle)"]
    EURC["EURC<br/>(test token)"]
    R1["Reflector FX"]
    R2["Reflector CEX"]
    CL["Chainlink"]
  end
  K["Keeper<br/>(GitHub Actions, every 5 min)"]
  CCTP["Circle CCTP<br/>(other chains)"]

  UI --> C
  PQ --> C
  C -->|"transactions"| F
  K -->|"fix, mark, close out"| F
  F -->|"price as of the fixing time"| R1 & R2 & CL
  F <-->|"deposits, delivery, withdrawals"| USDC & EURC
  CCTP -->|"mint and credit"| F
```

| Part                | What it does                                                                                        |
| ------------------- | --------------------------------------------------------------------------------------------------- |
| `contracts/fixwell` | Soroban contract: accounts, margin, price guard, fixing, delivery, close-out. No admin, no upgrade. |
| `packages/client`   | TypeScript client shared by the app and the scripts: calls, ML-DSA signing, muxed addresses, CCTP.  |
| `app`               | React app. Everything it shows is read from the chain in the browser.                               |
| `scripts`           | Demos, the keeper, deployment and a feed check.                                                     |

## Working flow

```mermaid
sequenceDiagram
  autonumber
  actor I as Importer (buys EURC)
  actor E as Exporter (sells EURC)
  participant F as Fixwell contract
  participant O as Price feeds

  E->>F: open(amount, rate, fixing time) + 5% margin
  I->>F: accept + 5% margin
  Note over F: Rate locked
  loop Until the fixing time
    F->>O: mark against the market
    F-->>I: margin call if the rate moved against them
  end
  Note over F,O: Fixing time + 60 s
  F->>O: price as of the fixing time
  O-->>F: median of fresh feeds within 1%
  I->>F: deliver USDC (ML-DSA signature)
  E->>F: deliver EURC (ML-DSA signature)
  F-->>I: EURC + margin back
  F-->>E: USDC + margin back
```

A forward moves through these states:

```mermaid
stateDiagram-v2
  [*] --> Offered: open
  Offered --> Cancelled: cancel
  Offered --> Active: accept
  Active --> Liquidated: margin call not met
  Active --> Fixed: fix
  Fixed --> Settled: both deliver
  Fixed --> ClosedOut: deadline missed
  Active --> ClosedOut: no fixing, deadline missed
  Active --> Settled: both deliver at the agreed rate (feeds down)
  Settled --> [*]
  Cancelled --> [*]
  Liquidated --> [*]
  ClosedOut --> [*]
```

## How a forward works

1. **Offer.** One side signs the amount, rate, fixing time and delivery deadline, and 5% margin is
   locked.
2. **Accept.** The other side signs the same terms and posts the same margin. The rate is now locked.
3. **Margin.** Until the fixing time, anybody can ask the contract to mark the forward against the
   market. Below 3%, the losing side has five minutes to top up. After that, or once its margin is
   used up, anybody can liquidate.
4. **Fixing.** From 60 seconds after the fixing time, anybody can record the rate. The contract asks
   each feed for its price _as of the fixing time_, so nobody can pick a better moment.
5. **Delivery.** Each side signs with its ML-DSA key. The second delivery exchanges both currencies
   and returns both margins, in one transaction.
6. **Close-out.** If one side misses the deadline, its margin pays the other side's loss at the fixing
   rate plus a 1% penalty.

There is no admin key, and the contract cannot be upgraded.

### Price guard

The guard asks every source, drops the ones that do not answer, are too old, or are more than 1% from
the median, and takes the median of the rest. At least two sources from two different operators must
remain. Otherwise there is no price, and nothing can be fixed or liquidated. If the feeds stay down
for the whole fixing window, both sides can still deliver at the agreed rate.

### What it uses from Protocol 30

- **ML-DSA signatures (CAP-87).** Opening, accepting, topping up, cancelling and withdrawing need a
  post-quantum ML-DSA-44 signature as well as the wallet's own. Delivery needs only the ML-DSA
  signature, so anybody can submit it and pay the fee. The contract checks signatures with the host
  function. `npm run demo` also changes one bit of each signature to show that it is refused.
- **Muxed contract addresses (CAP-84).** Every account has its own `W…` deposit address. They all
  lead to the one contract.
- **Millisecond close times (CAP-88).** The proof page shows when the ledger with the fixing closed,
  to the millisecond. It recomputes the hash of the ledger header it read this from.

### Deposits

- `deposit` moves tokens from a Stellar account.
- A CCTP transfer from another chain is minted and credited in one transaction. Only the contract can
  complete it, and the account comes from the burn message.
- A plain transfer to a `W…` address has to be credited by the keeper, because a contract is not
  called when it receives tokens. This is the one trusted role, described below.

### Asset checks

The contract accepts exactly two tokens. At deployment it checks that each is the Stellar Asset
Contract of the expected code and issuer, with 7 decimals. It refuses new forwards while an issuer has
frozen its balance. Contracts cannot read an issuer's flags, so the deploy script and the app read
from Horizon whether an issuer can freeze, claw back or must approve holders.

## Proof on testnet

Every claim here can be checked on the explorer. The app's **Proof** page reads the same data live:
every forward, its feeds, its transactions, and what the contract holds against what it owes.

| What                      | Value                                                                                                                                                                   |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fixwell contract          | [`CDXODYQQYYIWUYPYFVN4GYB6DWAXFR5S5FAIYSVYRF5LTO4VC2ML4L6I`](https://stellar.expert/explorer/testnet/contract/CDXODYQQYYIWUYPYFVN4GYB6DWAXFR5S5FAIYSVYRF5LTO4VC2ML4L6I) |
| Wasm SHA-256              | `0bf98f10b53cab0b0cc52c46003cd99bf8f65bf3720e5b784c84876affdfcaf0`                                                                                                      |
| USDC (Circle)             | [`CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`](https://stellar.expert/explorer/testnet/contract/CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA) |
| EURC (our own test token) | [`CAJJL4P5MAGFNU6US5FFUBG4WTVW2KVEVRICNXOQUEMMQHESEPL63XSQ`](https://stellar.expert/explorer/testnet/contract/CAJJL4P5MAGFNU6US5FFUBG4WTVW2KVEVRICNXOQUEMMQHESEPL63XSQ) |
| Deployment                | [`1a7ba84f…`](https://stellar.expert/explorer/testnet/tx/1a7ba84f4ce995852cc77a55a077dad5e99dae34b598df85ee4a376d0d14cec8)                                              |

**Forward 1, settled.** The fixing was recorded in ledger 6346178, closed at
2026-12-20T08:15:46.314Z.
[Open](https://stellar.expert/explorer/testnet/tx/b175d5cc42396a58bfdb6d46b3e8719473313efe7706149237cc66908228d149),
[accept](https://stellar.expert/explorer/testnet/tx/e5d1923d2479e46bec6d19b1e614e800d36b7d0e6d48d0f16883621b40ae462b),
[fix](https://stellar.expert/explorer/testnet/tx/3f695be428bcc8a700637ecada75ba3ef9d04a544ebd42ab23d5378ef7f11b54),
[importer delivers](https://stellar.expert/explorer/testnet/tx/78b2b7edf940ae2790fd09b7d44fa1304c3edfbb69a8ec3ed1f5e4af57aa9dc4),
[exporter delivers](https://stellar.expert/explorer/testnet/tx/68a26a653ea3dcfe5f4d527a6c34df432594f38a0ddc26a9524f7cea347b07f8),
[withdraw](https://stellar.expert/explorer/testnet/tx/52ab7299236c018a893d9897f27dfbdc4722d6482448bcf235566be5f628fb7a).

**Forward 2, the seller did not deliver.**
[Open](https://stellar.expert/explorer/testnet/tx/85db6b40d825ef22b0e48eccf4ed3e7f1bd8d9f59c3c2bc4bda8005b6bab568c),
[accept](https://stellar.expert/explorer/testnet/tx/fe4d7d88daf9a7147b987d35acf87413409f1b0084695c8f332d7b689f55f4c5),
[fix](https://stellar.expert/explorer/testnet/tx/fc1fa3724092c352b6c52f2e7503fddcc76a527fd60e97874f4b483e58fd80e5),
[importer delivers](https://stellar.expert/explorer/testnet/tx/717a78f8f3917e05434b58821ec07f27b9d948dc7ae1743cddc65d53ccb70eb2),
[close out](https://stellar.expert/explorer/testnet/tx/9cebe2251d42700ec237489e69f7a04a84ea549b44b900d5b1555fb89d162777).

**Margin**, on forwards agreed above the market rate on purpose.
[Margin call](https://stellar.expert/explorer/testnet/tx/61a98bf53bd4c4c595345ae7833aa0a6fb724906a35645d9fb46279a9c00ab63),
[top up](https://stellar.expert/explorer/testnet/tx/6932c19009a0a67449bdf93681d4fd2648de4aadb343d9b9f62a90bbeec50ba8),
[liquidation](https://stellar.expert/explorer/testnet/tx/56cba1cb7423ef36752c36ac82be55fd53b9e2a68b0337e093b8423db14b0e6b).

**Deposits.**
[Burn of 15 USDC on Arc testnet](https://explorer.testnet.arc.io/tx/0x6e186fc5d8afaed13e51a8335d975e5af9e664d277b0c9d29c1ef69f2a61f0e0)
and [its credit on Stellar](https://stellar.expert/explorer/testnet/tx/6e970d867b27286044a164135d0bd1d928ae29014918f8fef33a71c96899b6af).
[Plain transfer to a `W…` address](https://stellar.expert/explorer/testnet/tx/43a6c7fa746752414da4e18a8aedfacca6c0bca7acb0b4dcd012d78d2c4bb99f)
and [its credit](https://stellar.expert/explorer/testnet/tx/0c4bbc5ab4f8ac52f8b49f1d0fb93bd4b7541e29838d91cdeb0344ebe8d9c2f5).

The companies in these transactions are our own test accounts, not customers.

## What is missing or simplified

- **EURC is our own test token.** Circle's testnet EURC has no market to buy it on, so the deploy
  script issues a token and sells it on the testnet exchange. USDC is Circle's.
- **The feeds differ from the plan.** We planned Reflector, RedStone and Pyth. Testnet uses two
  Reflector feeds and Chainlink, because RedStone has no euro feed there. Pyth needs a paid
  subscription and is not connected. On mainnet, Reflector, RedStone and Chainlink all publish the
  rate, as `npm run feeds` shows.
- **Two of the three testnet sources are Reflector.** The two-operator rule means Reflector alone
  cannot set a price, but also that fixings stop if Chainlink stops. Chainlink prices may be up to 26
  hours old here, because this feed updates about once a day.
- **The contract does not fix at an exact millisecond.** Contracts only see whole seconds. The
  millisecond time comes from the ledger header and is checked outside the contract.
- **Plain transfers need a trusted keeper.** It decides which account a transfer to a `W…` address
  belongs to. It can credit only tokens that arrived and are not yet credited, and each transfer only
  once, but it could name the wrong account or delay. The `Keeper` GitHub workflow runs a pass every five minutes (GitHub may start it late); it pays
  its fees from a fresh Friendbot account, so it holds no secret and credits no plain transfers.
  `deposit` and CCTP do not depend on it.
- **Margin is marked against today's market rate**, not a forward rate with interest. The difference
  is small for short forwards and grows with longer ones.
- **Margin does not cover every move.** If the rate jumps by more than the margin before anybody
  liquidates, the winning side loses the excess.
- **Demo companies keep their Stellar secret key in the browser's storage**, so one person can
  play both sides without a wallet. Any script on the page could read it. That is acceptable for
  testnet money only; a wallet user's Stellar key never reaches the app.
- **The app keeps the ML-DSA key in the browser's storage.** Clearing it loses access to the account.
  A real product needs a backup or a hardware key.
- **Wallet extensions are not tested.** The app connects them through Stellar Wallets Kit. We tested
  the whole flow with the demo companies, whose keys are in the browser.
- **The transaction list on the proof page** only goes back about a week, as far as the RPC keeps
  events. The fixing itself is contract state.

## Notes

The code here was written for Fixwell. The coin pictures were made with an AI image generator.

Licensed under [Apache 2.0](LICENSE).
