// Pure, deterministic eligibility + risk-limit engine. No network access (fixture-testable).
import type { TokenData, PoolData, Candle } from "./coingecko";

export const DEFAULT_RULES = {
  minLiquidityUsd: 50_000,
  minVolume24hUsd: 25_000,
  minMarketCapUsd: 100_000,
  maxMarketCapUsd: 250_000_000, // above this it's not "long tail"
  minPoolAgeDays: 7,
  minCandles: 72, // of the last 168 hourly
  maxLastCandleAgeSec: 3 * 3600,
  maxDailyVol: 0.35, // stdev of daily return implied by hourly log returns
  maxPoolDivergence: 0.05, // between the two deepest pools
};
export type Rules = typeof DEFAULT_RULES;

export interface Assessment {
  eligible: boolean;
  reasons: string[]; // failures
  warnings: string[];
  metrics: {
    priceUsd: number | null; marketCapUsd: number | null; marketCapIsFdv: boolean;
    liquidityUsd: number; volume24hUsd: number; poolCount: number; topPool: string | null;
    topPoolAgeDays: number | null; candles: number; lastCandleAgeSec: number | null;
    dailyVol: number | null; poolDivergence: number | null;
  };
  limits: null | {
    leverageBps: number; minCollateralUsdc: number; maxOrderCollateralUsdc: number;
    maxOpenInterestUsdc: number; maxStalenessSecs: number; maxPriceMoveBps: number; refundAfterSecs: number;
  };
}

export function dailyVolatility(c: Candle[]): number | null {
  const closes = c.map((x) => x.c).filter((x) => x > 0);
  if (closes.length < 3) return null;
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) r.push(Math.log(closes[i] / closes[i - 1]));
  const mean = r.reduce((s, x) => s + x, 0) / r.length;
  const v = r.reduce((s, x) => s + (x - mean) ** 2, 0) / (r.length - 1);
  return Math.sqrt(v) * Math.sqrt(24);
}

export function assess(
  token: TokenData | null, pools: PoolData[], candles: Candle[], nowSec: number,
  info: { mintAuthority?: string | null; freezeAuthority?: string | null } = {}, rules: Rules = DEFAULT_RULES,
): Assessment {
  const reasons: string[] = [];
  const warnings: string[] = [];
  const sorted = [...pools].sort((a, b) => b.reserveUsd - a.reserveUsd);
  const top = sorted[0] ?? null;
  const liquidityUsd = sorted.reduce((s, p) => s + p.reserveUsd, 0);
  const volume24hUsd = token?.volume24hUsd ?? sorted.reduce((s, p) => s + p.volume24hUsd, 0);
  const mc = token?.marketCapUsd ?? token?.fdvUsd ?? null;
  const marketCapIsFdv = token?.marketCapUsd == null && token?.fdvUsd != null;
  const topPoolAgeDays = top?.createdAt ? (nowSec - Date.parse(top.createdAt) / 1000) / 86400 : null;
  const lastCandleAgeSec = candles.length ? nowSec - candles[candles.length - 1].t : null;
  const dailyVol = dailyVolatility(candles);
  let poolDivergence: number | null = null;
  if (sorted.length >= 2 && sorted[0].tokenPriceUsd && sorted[1].tokenPriceUsd && sorted[1].reserveUsd >= rules.minLiquidityUsd / 5) {
    const [a, b] = [sorted[0].tokenPriceUsd!, sorted[1].tokenPriceUsd!];
    poolDivergence = Math.abs(a - b) / Math.min(a, b);
  }

  if (!token) reasons.push("token not found on CoinGecko on-chain API");
  if (!token?.priceUsd) reasons.push("no USD price available");
  if (liquidityUsd < rules.minLiquidityUsd) reasons.push(`liquidity $${liquidityUsd.toFixed(0)} < $${rules.minLiquidityUsd}`);
  if (volume24hUsd < rules.minVolume24hUsd) reasons.push(`24h volume $${volume24hUsd.toFixed(0)} < $${rules.minVolume24hUsd}`);
  if (mc == null) reasons.push("no market cap / FDV");
  else if (mc < rules.minMarketCapUsd) reasons.push(`market cap $${mc.toFixed(0)} below floor`);
  else if (mc > rules.maxMarketCapUsd) reasons.push(`market cap $${mc.toFixed(0)} too large for long-tail track`);
  if (marketCapIsFdv) warnings.push("market cap unavailable; using FDV");
  if (topPoolAgeDays == null || topPoolAgeDays < rules.minPoolAgeDays) reasons.push(`deepest pool younger than ${rules.minPoolAgeDays}d`);
  if (candles.length < rules.minCandles) reasons.push(`only ${candles.length} hourly candles (< ${rules.minCandles})`);
  if (lastCandleAgeSec == null || lastCandleAgeSec > rules.maxLastCandleAgeSec) reasons.push("price data stale");
  if (dailyVol == null) reasons.push("volatility unknown");
  else if (dailyVol > rules.maxDailyVol) reasons.push(`daily volatility ${(dailyVol * 100).toFixed(1)}% > ${rules.maxDailyVol * 100}%`);
  if (poolDivergence != null && poolDivergence > rules.maxPoolDivergence) reasons.push(`pool price divergence ${(poolDivergence * 100).toFixed(1)}%`);
  if (info.mintAuthority) warnings.push(`mint authority NOT revoked (${info.mintAuthority})`);
  if (info.freezeAuthority) warnings.push(`freeze authority NOT revoked (${info.freezeAuthority})`);

  const eligible = reasons.length === 0;
  let limits: Assessment["limits"] = null;
  if (eligible) {
    const leverageBps = dailyVol! < 0.08 ? 20_000 : 10_000; // conservative; on-chain cap is 3x
    const maxOrder = Math.max(10, Math.min(5_000, Math.floor(liquidityUsd * 0.01)));
    const maxOi = Math.max(maxOrder, Math.min(50_000, Math.floor(liquidityUsd * 0.05)));
    // circuit breaker: a single update > ~3 daily sigmas (min 15%, max 60%) pauses the market
    const maxPriceMoveBps = Math.round(Math.min(6_000, Math.max(1_500, dailyVol! * 3 * 10_000)));
    limits = { leverageBps, minCollateralUsdc: 1, maxOrderCollateralUsdc: maxOrder, maxOpenInterestUsdc: maxOi, maxStalenessSecs: 900, maxPriceMoveBps, refundAfterSecs: 7 * 86400 };
  }
  return {
    eligible, reasons, warnings, limits,
    metrics: {
      priceUsd: token?.priceUsd ?? null, marketCapUsd: mc, marketCapIsFdv, liquidityUsd, volume24hUsd,
      poolCount: pools.length, topPool: top?.address ?? null, topPoolAgeDays, candles: candles.length,
      lastCandleAgeSec, dailyVol, poolDivergence,
    },
  };
}
