import {
  Account as SourceAccount,
  BASE_FEE,
  contract as sc,
  encodeMuxedContractAddress,
  Keypair,
  nativeToScVal,
  Operation,
  rpc,
  scValToNative,
  SorobanDataBuilder,
  StrKey,
  Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk";

import type { Deployment } from "./network.ts";
import { instructionMessage, type PqKey } from "./pq.ts";
import { SPEC } from "./spec.ts";
import type {
  Account,
  Balance,
  Config,
  Fixing,
  Forward,
  MarginCall,
  PqProof,
  Price,
  Terms,
} from "./types.ts";
import { isFinished } from "./types.ts";

export const spec = new sc.Spec(SPEC);

const ERRORS = new Map(spec.errorCases().map((c) => [c.value, c.name.toString()]));

/** A failed contract call. `code` is the contract's error name when it has one. */
export class ContractError extends Error {
  readonly code: string | undefined;
  constructor(method: string, detail: string) {
    const number = /Error\(Contract, #(\d+)\)/.exec(detail)?.[1];
    const code = number === undefined ? undefined : ERRORS.get(Number(number));
    super(`${method}: ${code ?? detail.split("\n")[0]}`);
    this.name = "ContractError";
    this.code = code;
  }
}

/** Signs transactions. Wallets and secret keys both fit. */
export interface TxSigner {
  publicKey: string;
  signTransaction(transactionXdr: string): Promise<string>;
}

export function keypairSigner(keypair: Keypair, passphrase: string): TxSigner {
  return {
    publicKey: keypair.publicKey(),
    async signTransaction(transactionXdr) {
      const tx = TransactionBuilder.fromXDR(transactionXdr, passphrase);
      tx.sign(keypair);
      return tx.toXDR();
    },
  };
}

export interface Sent<T> {
  hash: string;
  ledger: number;
  result: T;
}

/** The `W...` address that funds one account of the contract (CAP-84). */
export function depositAddress(contract: string, account: bigint): string {
  return encodeMuxedContractAddress(contract, account.toString());
}

const EMPTY_PROOF: PqProof = { key: new Uint8Array(1312), sig: new Uint8Array(2420) };

const proofVal = (key: Uint8Array, sig: Uint8Array) =>
  nativeToScVal({ key, sig }, { type: { key: ["symbol", "bytes"], sig: ["symbol", "bytes"] } });

// Views are read with a dry run, which needs a source account but not an existing one.
const VIEWER = StrKey.encodeEd25519PublicKey(new Uint8Array(32));

export class FixwellClient {
  readonly net: Deployment;
  readonly server: rpc.Server;
  readonly #finished = new Map<bigint, Forward>();

  constructor(net: Deployment) {
    this.net = net;
    this.server = new rpc.Server(net.rpcUrl);
  }

  // ---- Transport ----

  async #view<T>(method: string, args: object = {}): Promise<T> {
    const op = this.#call(this.net.contract, method, spec.funcArgsToScVals(method, args));
    const tx = new TransactionBuilder(new SourceAccount(VIEWER, "0"), {
      fee: BASE_FEE,
      networkPassphrase: this.net.passphrase,
    })
      .addOperation(op)
      .setTimeout(60)
      .build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new ContractError(method, sim.error);
    return this.#decode<T>(method, sim.result!.retval);
  }

  #call(contract: string, method: string, args: xdr.ScVal[]) {
    return Operation.invokeContractFunction({ contract, function: method, args });
  }

  #decode<T>(method: string, value: xdr.ScVal): T {
    const decoded: unknown = spec.funcResToNative(method, value);
    return (decoded instanceof sc.Ok ? decoded.unwrap() : decoded) as T;
  }

  /**
   * Dry-runs, signs, submits and waits.
   *
   * Two transactions in one ledger can compete for the next account or forward
   * number. The loser fails on chain without any effect, so it is dry-run and
   * sent again.
   */
  async submit(
    signer: TxSigner,
    label: string,
    operation: xdr.Operation,
    data?: xdr.SorobanTransactionData,
  ) {
    for (let attempt = 1; ; attempt++) {
      const { hash, outcome } = await this.#submitOnce(signer, label, operation, data);
      if (outcome.status === rpc.Api.GetTransactionStatus.SUCCESS) {
        return { hash, ledger: outcome.ledger, value: outcome.returnValue };
      }
      if (outcome.status === rpc.Api.GetTransactionStatus.NOT_FOUND) {
        throw new ContractError(label, `no result yet for transaction ${hash}`);
      }
      if (attempt === 3) throw new ContractError(label, `transaction ${hash} failed`);
    }
  }

  async #submitOnce(
    signer: TxSigner,
    label: string,
    operation: xdr.Operation,
    data?: xdr.SorobanTransactionData,
  ) {
    const source = await this.server.getAccount(signer.publicKey);
    const builder = new TransactionBuilder(source, {
      fee: "100000",
      networkPassphrase: this.net.passphrase,
    }).addOperation(operation);
    if (data) builder.setSorobanData(data);
    const tx = builder.setTimeout(60).build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) throw new ContractError(label, sim.error);
    const prepared = rpc.assembleTransaction(tx, sim).build();
    const signed = TransactionBuilder.fromXDR(
      await signer.signTransaction(prepared.toXDR()),
      this.net.passphrase,
    ) as Transaction;
    const sent = await this.server.sendTransaction(signed);
    if (sent.status !== "PENDING") {
      throw new ContractError(label, `not accepted by the network (${sent.status})`);
    }
    const outcome = await this.server.pollTransaction(sent.hash, { attempts: 40 });
    return { hash: sent.hash, outcome };
  }

  /** Keeps ledger entries alive for `ledgers` more ledgers. Anyone can pay for this. */
  async extendTtl(signer: TxSigner, keys: xdr.LedgerKey[], ledgers: number): Promise<string> {
    const data = new SorobanDataBuilder().setReadOnly(keys).build();
    const op = Operation.extendFootprintTtl({ extendTo: ledgers });
    return (await this.submit(signer, "extend TTL", op, data)).hash;
  }

  async #send<T>(signer: TxSigner, method: string, args: xdr.ScVal[]): Promise<Sent<T>> {
    const op = this.#call(this.net.contract, method, args);
    const { hash, ledger, value } = await this.submit(signer, method, op);
    return { hash, ledger, result: this.#decode<T>(method, value!) };
  }

  /** Sends a method whose last argument is an ML-DSA signature over the others. */
  async #sendSigned<T>(
    signer: TxSigner,
    key: PqKey,
    method: string,
    args: { account: bigint } & Record<string, unknown>,
    nonce?: bigint,
  ): Promise<Sent<T>> {
    const unsigned = this.#unsignedArgs(method, args);
    const sig = this.#sign(
      key,
      method,
      args.account,
      nonce ?? (await this.account(args.account)).nonce,
      unsigned,
    );
    return this.#send<T>(signer, method, [...unsigned, proofVal(key.publicKey, sig)]);
  }

  #unsignedArgs(method: string, args: object): xdr.ScVal[] {
    // The spec wants every argument, so encode with an empty proof and drop it.
    const all = spec.funcArgsToScVals(method, { ...args, proof: EMPTY_PROOF });
    return all.slice(0, -1);
  }

  #sign(key: PqKey, method: string, account: bigint, nonce: bigint, args: xdr.ScVal[]) {
    return key.sign(
      instructionMessage(this.net.passphrase, this.net.contract, method, account, nonce, args),
    );
  }

  // ---- Dry runs ----

  /**
   * Runs any method without sending it, and throws what the contract throws.
   * A dry run takes every wallet's approval as given, so it answers what a
   * thief with the wallet could do. ML-DSA signatures are really verified.
   */
  dryRun = (method: string, args: object) => this.#view<unknown>(method, args);

  /** Signs `args` for `method`. Use 0 as the nonce for `deliver`. */
  signProof(
    key: PqKey,
    method: string,
    args: { account: bigint } & Record<string, unknown>,
    nonce: bigint,
  ): PqProof {
    const unsigned = this.#unsignedArgs(method, args);
    return { key: key.publicKey, sig: this.#sign(key, method, args.account, nonce, unsigned) };
  }

  // ---- Views ----

  contractScVal = () => nativeToScVal(this.net.contract, { type: "address" });

  config = () => this.#view<Config>("config");
  price = () => this.#view<Price>("price");
  owed = () => this.#view<Balance>("owed");
  account = (id: bigint) => this.#view<Account>("account", { id });
  accountOf = (owner: string) => this.#view<bigint | undefined>("account_of", { owner });
  balance = (account: bigint) => this.#view<Balance>("balance", { account });
  forward = (id: bigint) => this.#view<Forward>("forward", { id });
  forwardCount = () => this.#view<bigint>("forward_count");
  unattributed = (token: string) => this.#view<bigint>("unattributed", { token });

  /** All forwards. Finished ones cannot change, so they are read only once. */
  async forwards(): Promise<{ id: bigint; forward: Forward }[]> {
    const count = await this.forwardCount();
    const ids = Array.from({ length: Number(count) }, (_, i) => BigInt(i + 1));
    return Promise.all(
      ids.map(async (id) => {
        const forward = this.#finished.get(id) ?? (await this.forward(id));
        if (isFinished(forward)) this.#finished.set(id, forward);
        return { id, forward };
      }),
    );
  }

  /** Any token's balance, for wallet screens. */
  async tokenBalance(token: string, holder: string): Promise<bigint> {
    const tx = new TransactionBuilder(new SourceAccount(VIEWER, "0"), {
      fee: BASE_FEE,
      networkPassphrase: this.net.passphrase,
    })
      .addOperation(this.#call(token, "balance", [nativeToScVal(holder, { type: "address" })]))
      .setTimeout(60)
      .build();
    const sim = await this.server.simulateTransaction(tx);
    if (rpc.Api.isSimulationError(sim)) return 0n; // No trustline yet.
    return scValToNative(sim.result!.retval) as bigint;
  }

  // ---- Accounts and funds ----

  register(signer: TxSigner, key: PqKey) {
    const args = { owner: signer.publicKey, pq_key: key.publicKey };
    return this.#send<bigint>(signer, "register", spec.funcArgsToScVals("register", args));
  }

  rotateKey(signer: TxSigner, oldKey: PqKey, account: bigint, newKey: PqKey) {
    return this.#sendSigned<void>(signer, oldKey, "rotate_key", {
      account,
      new_key: newKey.publicKey,
    });
  }

  deposit(signer: TxSigner, token: string, account: bigint, amount: bigint) {
    const to = depositAddress(this.net.contract, account);
    const args = { from: signer.publicKey, token, to, amount };
    return this.#send<void>(signer, "deposit", spec.funcArgsToScVals("deposit", args));
  }

  /** A plain token transfer to the muxed deposit address, as an exchange would send it. */
  async transferToDepositAddress(
    signer: TxSigner,
    token: string,
    account: bigint,
    amount: bigint,
  ): Promise<Sent<void>> {
    const op = this.#call(token, "transfer", [
      nativeToScVal(signer.publicKey, { type: "address" }),
      nativeToScVal(depositAddress(this.net.contract, account), { type: "address" }),
      nativeToScVal(amount, { type: "i128" }),
    ]);
    const { hash, ledger } = await this.submit(signer, "transfer", op);
    return { hash, ledger, result: undefined };
  }

  creditTransfer(
    attributor: TxSigner,
    args: { account: bigint; token: string; amount: bigint; transfer: Uint8Array },
  ) {
    return this.#send<void>(
      attributor,
      "credit_transfer",
      spec.funcArgsToScVals("credit_transfer", args),
    );
  }

  depositCctp(signer: TxSigner, message: Uint8Array, attestation: Uint8Array) {
    const args = spec.funcArgsToScVals("deposit_cctp", { message, attestation });
    return this.#send<bigint>(signer, "deposit_cctp", args);
  }

  withdraw(
    signer: TxSigner,
    key: PqKey,
    args: { account: bigint; token: string; to: string; amount: bigint },
  ) {
    return this.#sendSigned<void>(signer, key, "withdraw", args);
  }

  // ---- Forwards ----

  open(signer: TxSigner, key: PqKey, account: bigint, terms: Terms) {
    return this.#sendSigned<bigint>(signer, key, "open", { account, terms });
  }

  cancel(signer: TxSigner, key: PqKey, account: bigint, id: bigint) {
    return this.#sendSigned<void>(signer, key, "cancel", { account, id });
  }

  accept(signer: TxSigner, key: PqKey, account: bigint, id: bigint, terms: Terms) {
    return this.#sendSigned<void>(signer, key, "accept", { account, id, terms });
  }

  topUp(signer: TxSigner, key: PqKey, account: bigint, id: bigint, amount: bigint) {
    return this.#sendSigned<void>(signer, key, "top_up", { account, id, amount });
  }

  #permissionless<T>(signer: TxSigner, method: string, id: bigint) {
    return this.#send<T>(signer, method, spec.funcArgsToScVals(method, { id }));
  }

  mark = (signer: TxSigner, id: bigint) =>
    this.#permissionless<MarginCall | undefined>(signer, "mark", id);
  liquidate = (signer: TxSigner, id: bigint) => this.#permissionless<void>(signer, "liquidate", id);
  fix = (signer: TxSigner, id: bigint) => this.#permissionless<Fixing>(signer, "fix", id);
  closeOut = (signer: TxSigner, id: bigint) => this.#permissionless<void>(signer, "close_out", id);

  /** The ML-DSA proof that settles one side. It can be made offline and relayed. */
  signDelivery(key: PqKey, account: bigint, id: bigint, fixingRate: bigint): PqProof {
    return this.signProof(key, "deliver", { account, id, fixing_rate: fixingRate }, 0n);
  }

  /** `relayer` pays the fee and needs no relation to the account. */
  deliver(
    relayer: TxSigner,
    args: { account: bigint; id: bigint; fixing_rate: bigint; proof: PqProof },
  ) {
    return this.#send<number>(relayer, "deliver", spec.funcArgsToScVals("deliver", args));
  }
}
