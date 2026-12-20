import type { Deployment } from "./network.ts";

export interface AssetReport {
  code: string;
  issuer: string;
  homeDomain: string | undefined;
  /** Holders need the issuer's approval. */
  authRequired: boolean;
  /** The issuer can freeze a holder's balance. */
  authRevocable: boolean;
  /** The issuer can take tokens back. */
  clawback: boolean;
  /** The flags can never change again. */
  immutable: boolean;
}

/**
 * Issuer flags, read from Horizon. Contracts cannot see them: on chain, Fixwell
 * checks that each token is the Stellar Asset Contract of the expected issuer
 * and that its own balance is not frozen.
 */
export async function assetReport(
  net: Deployment,
  asset: { code: string; issuer: string },
): Promise<AssetReport> {
  const res = await fetch(`${net.horizonUrl}/accounts/${asset.issuer}`);
  if (!res.ok) throw new Error(`Issuer of ${asset.code}: HTTP ${res.status}`);
  const { flags, home_domain } = (await res.json()) as {
    flags: Record<string, boolean>;
    home_domain?: string;
  };
  return {
    code: asset.code,
    issuer: asset.issuer,
    homeDomain: home_domain,
    authRequired: flags.auth_required ?? false,
    authRevocable: flags.auth_revocable ?? false,
    clawback: flags.auth_clawback_enabled ?? false,
    immutable: flags.auth_immutable ?? false,
  };
}
