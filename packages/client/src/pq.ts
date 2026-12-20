import { sha256 } from "@noble/hashes/sha2.js";
import { ml_dsa44 } from "@noble/post-quantum/ml-dsa.js";
import { Address, xdr } from "@stellar/stellar-sdk";

/** Must match `CONTEXT` in contracts/fixwell/src/pq.rs. */
const CONTEXT = new TextEncoder().encode("fixwell/v1");

/** An ML-DSA-44 key pair, kept as the 32 byte seed it is derived from. */
export class PqKey {
  readonly seed: Uint8Array;
  readonly publicKey: Uint8Array;
  readonly #secretKey: Uint8Array;

  constructor(seed: Uint8Array) {
    if (seed.length !== 32) throw new Error("An ML-DSA seed has 32 bytes");
    const pair = ml_dsa44.keygen(seed);
    this.seed = seed;
    this.publicKey = pair.publicKey;
    this.#secretKey = pair.secretKey;
  }

  static random(): PqKey {
    return new PqKey(crypto.getRandomValues(new Uint8Array(32)));
  }

  sign(message: Uint8Array): Uint8Array {
    return ml_dsa44.sign(message, this.#secretKey, { context: CONTEXT });
  }
}

export function verify(sig: Uint8Array, message: Uint8Array, publicKey: Uint8Array): boolean {
  return ml_dsa44.verify(sig, message, publicKey, { context: CONTEXT });
}

/** The exact bytes the contract rebuilds and verifies. */
export function instructionMessage(
  passphrase: string,
  contract: string,
  action: string,
  account: bigint,
  nonce: bigint,
  args: xdr.ScVal[],
): Uint8Array {
  const networkId = sha256(new TextEncoder().encode(passphrase));
  return xdr.ScVal.scvVec([
    xdr.ScVal.scvBytes(networkId),
    new Address(contract).toScVal(),
    xdr.ScVal.scvSymbol(action),
    xdr.ScVal.scvU64(account),
    xdr.ScVal.scvU64(nonce),
    xdr.ScVal.scvVec(args),
  ]).toXDR();
}
