import testnet from "../../../deployments/testnet.json" with { type: "json" };

export interface Deployment {
  passphrase: string;
  rpcUrl: string;
  horizonUrl: string;
  friendbotUrl: string;
  explorerUrl: string;
  contract: string;
  deployedAtLedger: number;
  wasmHash: string;
  usdc: { code: string; issuer: string; contract: string };
  eurc: { code: string; issuer: string; contract: string };
}

export const TESTNET: Deployment = testnet;
