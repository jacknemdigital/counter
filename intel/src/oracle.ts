// Multi-pool price aggregation. Distinct pool addresses are the unit of independence.
// NOTE: CoinGecko's token price is derived from these same pools, so it is a cross-check, not an independent source.
import { getPools, getToken, type PoolData } from "./coingecko";

export interface OracleSource { pool: string; dex: string; liquidityUsd: number; priceUsd: number | null; included: boolean; reason?: string }
export interface OracleResult {
  ok: boolean; priceUsd: number | null; method: "liquidity-weighted-median"; sources: OracleSource[];
  independentPools: number; divergenceBps: number | null; cgTokenPriceUsd: number | null; reason?: string;
}
export const ORACLE_RULES = { minPoolLiquidityUsd: 10_000, outlierPct: 0.05, agreePct: 0.03, singleSourceLiquidityUsd: 250_000 };

function weightedMedian(items: { p: number; w: number }[]): number {
  const s = [...items].sort((a, b) => a.p - b.p);
  const total = s.reduce((x, i) => x + i.w, 0);
  let acc = 0;
  for (const i of s) { acc += i.w; if (acc >= total / 2) return i.p; }
  return s[s.length - 1].p;
}

export function aggregateFromPools(pools: Pick<PoolData, "address" | "dex" | "reserveUsd" | "tokenPriceUsd">[], cgTokenPriceUsd: number | null = null): OracleResult {
  const R = ORACLE_RULES;
  const sources: OracleSource[] = pools.map((p) => {
    const s: OracleSource = { pool: p.address, dex: p.dex, liquidityUsd: p.reserveUsd, priceUsd: p.tokenPriceUsd, included: false };
    if (!p.tokenPriceUsd || p.tokenPriceUsd <= 0) s.reason = "no price";
    else if (p.reserveUsd < R.minPoolLiquidityUsd) s.reason = "liquidity below $10k";
    return s;
  });
  const dedup = new Map<string, OracleSource>();
  for (const s of sources) if (!s.reason && !dedup.has(s.pool)) dedup.set(s.pool, s); else if (!s.reason) s.reason = "duplicate pool";
  const cand = [...dedup.values()];
  const fail = (reason: string, med: number | null = null): OracleResult =>
    ({ ok: false, priceUsd: med, method: "liquidity-weighted-median", sources, independentPools: 0, divergenceBps: null, cgTokenPriceUsd, reason });
  if (!cand.length) return fail("no pool with >= $10k liquidity and a price");
  const med0 = weightedMedian(cand.map((c) => ({ p: c.priceUsd!, w: c.liquidityUsd })));
  const kept: OracleSource[] = [];
  for (const c of cand) {
    if (Math.abs(c.priceUsd! - med0) / med0 > R.outlierPct) c.reason = "outlier > 5% from median";
    else kept.push(c);
  }
  const med = weightedMedian(kept.map((c) => ({ p: c.priceUsd!, w: c.liquidityUsd })));
  const within = kept.filter((c) => Math.abs(c.priceUsd! - med) / med <= R.agreePct);
  within.forEach((c) => (c.included = true));
  kept.filter((c) => !c.included).forEach((c) => (c.reason = "not within 3% of median"));
  const divergenceBps = within.length ? Math.round(Math.max(...within.map((c) => Math.abs(c.priceUsd! - med) / med)) * 10_000) : null;
  const base = { method: "liquidity-weighted-median" as const, sources, independentPools: within.length, divergenceBps, cgTokenPriceUsd };
  if (within.length >= 2) return { ok: true, priceUsd: med, ...base };
  if (within.length === 1 && within[0].liquidityUsd >= R.singleSourceLiquidityUsd) return { ok: true, priceUsd: within[0].priceUsd, ...base, reason: "single-source" };
  return { ok: false, priceUsd: within[0]?.priceUsd ?? med, ...base, reason: "fewer than 2 independent pools within 3% and no single pool >= $250k" };
}

export async function aggregatePrice(mint: string): Promise<OracleResult> {
  const [pools, token] = await Promise.all([getPools(mint), getToken(mint)]);
  return aggregateFromPools(pools, token?.priceUsd ?? null);
}
