/*
 * How many proxy hops in front of the server to trust when working out a
 * visitor's address (Express "trust proxy"). The address feeds the per-network
 * limits (votes, admin PIN lockout, badge and exhibitor wrong-code limits).
 *
 * TRUST_PROXY_HOPS unset = 1, exactly as on Replit today.
 *
 * Only a whole number from 0 to 5 is accepted. "true" (trust everything) is
 * refused on purpose: Render passes on whatever X-Forwarded-For a visitor
 * sends and only adds to it, so trusting every hop would let anyone pick their
 * own address and dodge the limits. Too FEW hops makes many visitors look like
 * one address (they share limits); too MANY lets a visitor fake theirs. The
 * admin page /api/admin/client-address shows which number is right on a live
 * server (docs/MIGRATION_OFF_REPLIT.md).
 */

export const DEFAULT_TRUST_PROXY_HOPS = 1;
export const MAX_TRUST_PROXY_HOPS = 5;

export class ProxyTrustConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProxyTrustConfigError";
  }
}

export function trustProxyHopsFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const raw = (env["TRUST_PROXY_HOPS"] ?? "").trim();
  if (raw === "") return DEFAULT_TRUST_PROXY_HOPS;
  if (!/^\d+$/.test(raw) || Number(raw) > MAX_TRUST_PROXY_HOPS) {
    throw new ProxyTrustConfigError(
      `TRUST_PROXY_HOPS must be a whole number from 0 to ${MAX_TRUST_PROXY_HOPS} (unset means ${DEFAULT_TRUST_PROXY_HOPS}).`,
    );
  }
  return Number(raw);
}

/**
 * What Express would pick as the visitor's address for each hop count, from
 * the connection's own address and the X-Forwarded-For list. Mirrors
 * proxy-addr: walk from the right, skipping `hops` trusted entries.
 */
export function addressForEachHopCount(socketAddress: string, forwardedFor: string | undefined, maxHops = MAX_TRUST_PROXY_HOPS): Array<{ hops: number; address: string }> {
  const chain = [socketAddress, ...(forwardedFor ?? "").split(",").map((s) => s.trim()).filter(Boolean).reverse()];
  const out: Array<{ hops: number; address: string }> = [];
  for (let hops = 0; hops <= maxHops; hops++) {
    out.push({ hops, address: chain[Math.min(hops, chain.length - 1)] });
  }
  return out;
}
