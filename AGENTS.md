# Fixwell, for agents

Fixwell is a deliverable USDC/EURC FX forward on Stellar testnet. The README has the full story;
this file is the short version for running and checking it.

## How to run

Live app: https://fixwell-fx.vercel.app (testnet).

Node.js 22.18 or newer. No environment variables and no secrets are needed: the contract is already
deployed, and every command creates its own funded testnet accounts.

```bash
npm install
npm run demo   # one forward from offer to settlement; prints every transaction link
npm run app    # web app on http://localhost:5173, then "Try it with two demo companies"
```

## Checks

```bash
npm test               # TypeScript client tests
npm run typecheck
npx prettier --check .
npm run test:contract  # 51 contract tests, needs Rust 1.95 (rust-toolchain.toml)
```

## Where things are

- `contracts/fixwell/src`: the Soroban contract; `test/` holds its tests.
- `packages/client/src`: TypeScript client used by the app and the scripts.
- `app/src`: the React app. Pages: Landing, Dashboard, Offers, My trades, Refusal room, Safety, Proof.
- `scripts`: demos, keeper, deployment. `deployments/testnet.json` has every address.

## On chain

Contract `CDXODYQQYYIWUYPYFVN4GYB6DWAXFR5S5FAIYSVYRF5LTO4VC2ML4L6I` on testnet. The README section
"On testnet" lists transaction hashes for a settlement, a default, a margin call, a liquidation and
both deposit routes.

## Rules for changes

- Never commit `.env.deploy`; it holds testnet deployment keys and git ignores it.
- The contract has no admin and no upgrade path. A change to its code means a new deployment.
