import assert from "node:assert/strict";
import { test } from "node:test";
import { StrKey, xdr } from "@stellar/stellar-sdk";

import {
  burnArguments,
  decodeLedgerClose,
  depositAddress,
  formatUnits,
  instructionMessage,
  ONE,
  parseUnits,
  pnl,
  PqKey,
  Side,
  spec,
  TESTNET,
  verify,
} from "../src/index.ts";
import ledger from "./ledger-6346178.json" with { type: "json" };

const key = new PqKey(new Uint8Array(32).fill(1));

test("amounts round-trip and never lose decimals silently", () => {
  assert.equal(parseUnits("1.07"), 10_700_000n);
  assert.equal(parseUnits("1234.0000001"), 12_340_000_001n);
  assert.equal(formatUnits(12_340_000_001n), "1,234.0000001");
  assert.equal(formatUnits(-5n * ONE), "-5.00");
  for (const bad of ["", "-1", "1.00000001", "1e5", "1,000", "."]) {
    assert.throws(() => parseUnits(bad), bad);
  }
});

test("profit and loss mirror each other", () => {
  assert.equal(pnl(Side.Buyer, 1_000n * ONE, 10_700_000n, 10_900_000n), 20n * ONE);
  assert.equal(pnl(Side.Seller, 1_000n * ONE, 10_700_000n, 10_900_000n), -20n * ONE);
});

test("ML-DSA signatures cover every part of an instruction", () => {
  const message = (account: bigint, nonce: bigint, action = "cancel") =>
    instructionMessage(TESTNET.passphrase, TESTNET.contract, action, account, nonce, [
      xdr.ScVal.scvU64(5n),
    ]);
  const sig = key.sign(message(1n, 0n));
  assert.equal(sig.length, 2420);
  assert.ok(verify(sig, message(1n, 0n), key.publicKey));
  assert.ok(!verify(sig, message(2n, 0n), key.publicKey));
  assert.ok(!verify(sig, message(1n, 1n), key.publicKey));
  assert.ok(!verify(sig, message(1n, 0n, "open"), key.publicKey));
  assert.ok(!verify(sig, message(1n, 0n), PqKey.random().publicKey));
});

test("a deposit address holds the contract and the account number", () => {
  const address = depositAddress(TESTNET.contract, 42n);
  assert.ok(address.startsWith("W"));
  assert.equal(address.length, 69); // MUXED_CONTRACT_STRKEY in cctp.rs
  const raw = StrKey.decodeMuxedContract(address);
  assert.deepEqual(
    Buffer.from(raw.slice(0, 32)),
    Buffer.from(StrKey.decodeContract(TESTNET.contract)),
  );
  assert.equal(new DataView(raw.buffer, raw.byteOffset + 32).getBigUint64(0), 42n);
});

test("a CCTP burn can only be completed by the contract", () => {
  const burn = burnArguments(TESTNET.contract, 42n);
  assert.equal(burn.mintRecipient, burn.destinationCaller);
  assert.equal(
    Buffer.from(burn.hookData.slice(2), "hex").toString(),
    depositAddress(TESTNET.contract, 42n),
  );
});

test("the close time comes from a header that matches the ledger hash", () => {
  const close = decodeLedgerClose(ledger.header_xdr, ledger.hash);
  assert.equal(close.sequence, 6346178);
  assert.equal(close.closeTimeMs, 1797754546314n);
  assert.throws(() => decodeLedgerClose(ledger.header_xdr, "00".repeat(32)), /does not match/);
});

test("the bundled interface is the deployed one", () => {
  const names = spec.funcs().map((f) => f.name.toString());
  for (const name of ["open", "accept", "fix", "deliver", "close_out", "deposit_cctp"]) {
    assert.ok(names.includes(name), name);
  }
});
