/**
 * Deploys Fixwell to testnet and writes deployments/testnet.json.
 *
 * USDC is Circle's testnet USDC. Circle's testnet EURC has no market and its
 * faucet cannot be scripted, so this issues a test EURC and sells it on the
 * testnet DEX. Keys go to .env.deploy, which git ignores.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import {
  Address,
  Asset,
  Contract,
  Keypair,
  Operation,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

import {
  assetReport,
  type Config,
  type Deployment,
  FixwellClient,
  fundWithFriendbot,
  keypairSigner,
  spec,
  submitClassic,
} from "@fixwell/client";
import { info, net, step, txLink } from "./lib.ts";

const KEYS = ".env.deploy";
const CCTP_TRANSMITTER = "CBJ6MTCKKZG73PMDZCJMSFRD7DQEMI4FKDH7CGDSV4W6FHCRBCQAVVJY";
const REFLECTOR_FX = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";
const REFLECTOR_CEX = "CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63";
const CHAINLINK = "CBUF6IADAWPWIDWRTHJNINKXHG2UTIQ6TU2F2HRAXWAI7OT3KJPKK6O4";
const CHAINLINK_EURC = "01962615c3000332";
const CHAINLINK_USDC = "01a80ff216000332";

const draft: Deployment = structuredClone(net);
const usdc = new Asset(draft.usdc.code, draft.usdc.issuer);

function loadKeys() {
  if (!existsSync(KEYS)) {
    const [deployer, issuer] = [Keypair.random(), Keypair.random()];
    writeFileSync(KEYS, `DEPLOYER=${deployer.secret()}\nEURC_ISSUER=${issuer.secret()}\n`);
    return { deployer, issuer, fresh: true };
  }
  const values = new Map(
    readFileSync(KEYS, "utf8")
      .trim()
      .split("\n")
      .map((line) => line.trim().split("=") as [string, string]),
  );
  return {
    deployer: Keypair.fromSecret(values.get("DEPLOYER")!),
    issuer: Keypair.fromSecret(values.get("EURC_ISSUER")!),
    fresh: false,
  };
}

const { deployer, issuer, fresh } = loadKeys();
const signer = keypairSigner(deployer, draft.passphrase);
const client = new FixwellClient(draft);
const eurc = new Asset("EURC", issuer.publicKey());
draft.eurc = {
  code: eurc.code,
  issuer: issuer.publicKey(),
  contract: eurc.contractId(draft.passphrase),
};

if (fresh) {
  step("Issuing test EURC");
  await fundWithFriendbot(draft, deployer.publicKey());
  await fundWithFriendbot(draft, issuer.publicKey());
  await submitClassic(draft, issuer, [
    Operation.changeTrust({ asset: usdc }),
    // Sells up to 100 million test EURC at 1.07 USDC, so anyone can get some.
    Operation.manageSellOffer({ selling: eurc, buying: usdc, amount: "100000000", price: "1.07" }),
  ]);
  const sac = await client.submit(
    signer,
    "deploy the EURC asset contract",
    Operation.createStellarAssetContract({ asset: eurc }),
  );
  info(`${eurc.code}:${eurc.issuer} ${txLink(sac.hash)}`);
}

step("Asset flags");
for (const asset of [draft.usdc, draft.eurc]) info(JSON.stringify(await assetReport(draft, asset)));

step("Uploading the contract");
const wasm = readFileSync("target/wasm32v1-none/release/fixwell.wasm");
draft.wasmHash = createHash("sha256").update(wasm).digest("hex");
const upload = await client.submit(signer, "upload", Operation.uploadContractWasm({ wasm }));
info(`${draft.wasmHash} ${txLink(upload.hash)}`);

const other = (symbol: string) => ({ tag: "Other" as const, values: [symbol] as [string] });
const dataId = (id: string) => new Uint8Array(Buffer.from(id.padEnd(64, "0"), "hex"));
const config: Config = {
  usdc: draft.usdc.contract,
  eurc: draft.eurc.contract,
  usdc_name: `USDC:${usdc.issuer}`,
  eurc_name: `EURC:${eurc.issuer}`,
  cctp_transmitter: CCTP_TRANSMITTER,
  attributor: deployer.publicKey(),
  guard: {
    sources: [
      {
        name: "reflector_fx",
        provider: "reflector",
        feed: { tag: "Sep40", values: [{ contract: REFLECTOR_FX, pair: [other("EUR")] }] },
        max_age: 900n,
      },
      {
        name: "reflector_cex",
        provider: "reflector",
        feed: {
          tag: "Sep40",
          values: [{ contract: REFLECTOR_CEX, pair: [other("EURC"), other("USDC")] }],
        },
        max_age: 900n,
      },
      {
        name: "chainlink",
        provider: "chainlink",
        feed: {
          tag: "Chainlink",
          values: [{ proxy: CHAINLINK, pair: [dataId(CHAINLINK_EURC), dataId(CHAINLINK_USDC)] }],
        },
        // Testnet rounds arrive about once a day.
        max_age: 93_600n,
      },
    ],
    min_feeds: 2,
    min_providers: 2,
    max_deviation_bps: 100,
  },
  initial_margin_bps: 500,
  maintenance_margin_bps: 300,
  default_penalty_bps: 100,
  cure_period: 300n,
  fix_delay: 60n,
  fix_window: 600n,
};

step("Creating the contract");
const created = await client.submit(
  signer,
  "create",
  Operation.createCustomContract({
    address: new Address(deployer.publicKey()),
    wasmHash: Buffer.from(draft.wasmHash, "hex"),
    salt: randomBytes(32),
    constructorArgs: spec.funcArgsToScVals("__constructor", { config }),
  }),
);
draft.contract = scValToNative(created.value!) as string;
draft.deployedAtLedger = created.ledger;
info(`${draft.contract} ${txLink(created.hash)}`);
writeFileSync("deployments/testnet.json", `${JSON.stringify(draft, null, 2)}\n`);

step("Paying the contract's rent for 60 days");
const instance = new Contract(draft.contract).getFootprint();
const code = xdr.LedgerKey.contractCode(
  new xdr.LedgerKeyContractCode({ hash: Buffer.from(draft.wasmHash, "hex") }),
);
const rent = await client.extendTtl(signer, [instance, code], 60 * 17_280);
info(txLink(rent));

step("Live rate");
console.log((await client.price()).quotes);
