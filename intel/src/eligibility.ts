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
  factors?: Factor[];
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
  const result: Assessment = {
    eligible, reasons, warnings, limits,
    metrics: {
      priceUsd: token?.priceUsd ?? null, marketCapUsd: mc, marketCapIsFdv, liquidityUsd, volume24hUsd,
      poolCount: pools.length, topPool: top?.address ?? null, topPoolAgeDays, candles: candles.length,
      lastCandleAgeSec, dailyVol, poolDivergence,
    },
  };
  result.factors = assessmentFactors(result, rules);
  return result;
}

// ---------------------------------------------------------------------------------------------
// Counter Eligibility screen v2: transparent factors, no composite score. See docs/ELIGIBILITY.md.
// Eligibility is NOT a safety rating and NOT a guarantee of counterparty demand.
export type FactorStatus = "pass" | "warn" | "fail" | "unknown";
export interface Factor { key: string; label: string; value: string; status: FactorStatus; detail: string }
export type Tier = "eligible" | "watch" | "ineligible" | "insufficient";
export interface Screen { tier: Tier; factors: Factor[] }

export interface ScreenInput {
  priceUsd: number | null; marketCapUsd: number | null; fdvUsd: number | null;
  liquidityUsd: number; volume24hUsd: number; txns24h: { buys: number; sells: number } | null;
  poolCount: number; pools: { liquidityUsd: number }[];
  poolAgeDays: number | null; liquidityConcentration: number | null; priceDivergence: number | null;
  authorities: { mintAuthority: string | null; freezeAuthority: string | null; tokenProgram: "spl-token" | "token-2022" | "unknown"; extensions?: string[] };
}

const usd = (n: number) => "$" + (n >= 1e9 ? (n / 1e9).toFixed(2) + "B" : n >= 1e6 ? (n / 1e6).toFixed(2) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : n.toFixed(0));
const F = (key: string, label: string, value: string, status: FactorStatus, detail: string): Factor => ({ key, label, value, status, detail });
const BAD_EXT = ["transferFeeConfig", "permanentDelegate", "nonTransferable", "transferHook"];

export function screenFactors(r: ScreenInput, rules: Rules = DEFAULT_RULES): Factor[] {
  const f: Factor[] = [];
  const liq = r.liquidityUsd;
  f.push(F("liquidity", "Spot liquidity", usd(liq), liq >= rules.minLiquidityUsd ? "pass" : liq >= 20_000 ? "warn" : "fail",
    `Sum of seen pool reserves; pass >= ${usd(rules.minLiquidityUsd)}, warn $20k-$50k.`));

  const conc = r.liquidityConcentration;
  f.push(conc == null ? F("concentration", "Liquidity reliability", "n/a", "unknown", "No pool data.")
    : F("concentration", "Liquidity reliability", `${(conc * 100).toFixed(0)}% in deepest pool`, conc > 0.95 && r.poolCount < 2 ? "warn" : "pass",
      conc > 0.95 && r.poolCount < 2 ? "Single pool holds nearly all liquidity." : "Liquidity is not wholly dependent on one pool."));

  const tx = r.txns24h ? r.txns24h.buys + r.txns24h.sells : null;
  f.push(F("activity", "Trading activity", `${usd(r.volume24hUsd)} vol${tx != null ? `, ${tx} txns` : ""}`,
    r.volume24hUsd >= rules.minVolume24hUsd ? (tx != null && tx < 50 ? "warn" : "pass") : "fail",
    `24h volume pass >= ${usd(rules.minVolume24hUsd)}; warn if fewer than 50 transactions.`));

  const age = r.poolAgeDays;
  f.push(age == null ? F("age", "Pool age", "n/a", "unknown", "Pool creation time missing.")
    : F("age", "Pool age", `${age.toFixed(1)}d`, age >= rules.minPoolAgeDays ? "pass" : "fail", `Deepest pool must be >= ${rules.minPoolAgeDays} days old.`));

  if (r.marketCapUsd != null) {
    const mc = r.marketCapUsd;
    f.push(F("mcap", "Market cap (circulating)", usd(mc), mc >= rules.minMarketCapUsd && mc <= rules.maxMarketCapUsd ? "pass" : "fail",
      `Long-tail band ${usd(rules.minMarketCapUsd)}-${usd(rules.maxMarketCapUsd)}.`));
  } else if (r.fdvUsd != null) {
    f.push(F("mcap", "Market cap (circulating)", `FDV ${usd(r.fdvUsd)}`, "warn", "Circulating cap unavailable; FDV shown but not used as market cap."));
  } else f.push(F("mcap", "Market cap (circulating)", "n/a", "unknown", "No market cap or FDV reported."));

  const indep = r.pools.filter((p) => p.liquidityUsd >= 10_000).length;
  f.push(F("sources", "Price-source quality", `${indep} pool${indep === 1 ? "" : "s"} >= $10k`, indep >= 2 ? "pass" : indep === 1 ? "warn" : "fail",
    "Independent pools with at least $10k liquidity (top 5 considered)."));

  const d = r.priceDivergence;
  f.push(d == null ? F("divergence", "Price divergence", "n/a", "unknown", "Needs 2+ pools with >= $10k liquidity.")
    : F("divergence", "Price divergence", `${(d * 100).toFixed(1)}%`, d <= 0.03 ? "pass" : d <= 0.10 ? "warn" : "fail", "Max deviation from median across deep pools; pass <= 3%, fail > 10%."));

  const a = r.authorities;
  const unk = a.tokenProgram === "unknown";
  f.push(unk ? F("mintAuth", "Mint authority", "unknown", "unknown", "On-chain mint account not read.")
    : F("mintAuth", "Mint authority", a.mintAuthority ? "present" : "revoked", a.mintAuthority ? "warn" : "pass", "A live mint authority can inflate supply."));
  f.push(unk ? F("freezeAuth", "Freeze authority", "unknown", "unknown", "On-chain mint account not read.")
    : F("freezeAuth", "Freeze authority", a.freezeAuthority ? "present" : "revoked", a.freezeAuthority ? "fail" : "pass", "A freeze authority can freeze holder (and escrow) balances."));
  const bad = (a.extensions ?? []).filter((x) => BAD_EXT.includes(x));
  f.push(unk ? F("program", "Token program", "unknown", "unknown", "Owner program not read.")
    : F("program", "Token program", a.tokenProgram, bad.length ? "fail" : a.tokenProgram === "token-2022" ? "warn" : "pass",
      bad.length ? `Dangerous extensions: ${bad.join(", ")}.` : a.tokenProgram === "token-2022" ? "Token-2022 mint; extensions add settlement risk." : "Standard SPL token."));
  f.push(F("volatility", "Volatility", "unknown", "unknown", "Computed in full assessment (hourly candles)."));
  return f;
}

export function screenToken(r: ScreenInput, rules: Rules = DEFAULT_RULES): Screen {
  const factors = screenFactors(r, rules);
  let tier: Tier;
  if (r.priceUsd == null || !(r.liquidityUsd > 0)) tier = "insufficient";
  else if (factors.some((x) => x.status === "fail")) tier = "ineligible";
  else if (factors.filter((x) => x.status === "warn").length >= 2) tier = "watch";
  else tier = "eligible";
  return { tier, factors };
}

/** Factors for the full assessment (same shape as the screen, plus real volatility from candles). */
export function assessmentFactors(a: Assessment, rules: Rules = DEFAULT_RULES): Factor[] {
  const m = a.metrics;
  const f: Factor[] = [];
  f.push(F("liquidity", "Spot liquidity", usd(m.liquidityUsd), m.liquidityUsd >= rules.minLiquidityUsd ? "pass" : m.liquidityUsd >= 20_000 ? "warn" : "fail", "Sum of pool reserves."));
  f.push(F("activity", "Trading activity", usd(m.volume24hUsd), m.volume24hUsd >= rules.minVolume24hUsd ? "pass" : "fail", "24h volume."));
  f.push(m.topPoolAgeDays == null ? F("age", "Pool age", "n/a", "unknown", "Missing.") : F("age", "Pool age", `${m.topPoolAgeDays.toFixed(1)}d`, m.topPoolAgeDays >= rules.minPoolAgeDays ? "pass" : "fail", "Deepest pool age."));
  f.push(m.marketCapUsd == null ? F("mcap", "Market cap", "n/a", "unknown", "Unavailable.")
    : F("mcap", m.marketCapIsFdv ? "Market cap (FDV fallback)" : "Market cap (circulating)", usd(m.marketCapUsd),
      m.marketCapIsFdv ? "warn" : m.marketCapUsd >= rules.minMarketCapUsd && m.marketCapUsd <= rules.maxMarketCapUsd ? "pass" : "fail", "Long-tail band."));
  f.push(m.poolDivergence == null ? F("divergence", "Pool divergence", "n/a", "unknown", "Needs two pools.")
    : F("divergence", "Pool divergence", `${(m.poolDivergence * 100).toFixed(1)}%`, m.poolDivergence <= rules.maxPoolDivergence ? "pass" : "fail", "Between two deepest pools."));
  f.push(m.dailyVol == null ? F("volatility", "Volatility", "unknown", "unknown", "Insufficient candles.")
    : F("volatility", "Volatility", `${(m.dailyVol * 100).toFixed(1)}% daily`, m.dailyVol <= rules.maxDailyVol ? (m.dailyVol > rules.maxDailyVol * 0.7 ? "warn" : "pass") : "fail", "Daily stdev from hourly log returns."));
  f.push(F("freshness", "Price freshness", m.lastCandleAgeSec == null ? "n/a" : `${Math.round(m.lastCandleAgeSec / 60)}m`, m.lastCandleAgeSec != null && m.lastCandleAgeSec <= rules.maxLastCandleAgeSec ? "pass" : "fail", "Age of last hourly candle."));
  return f;
}

/** Transparent ranking input (0-100) from real market fields only. See docs/ELIGIBILITY.md. */
export function activityScore(x: { change24h: number | null; volumeSpike: number | null; volume24hUsd: number; tier: Tier }): number {
  const move = Math.min(Math.abs(x.change24h ?? 0) / 50, 1); // |24h change| capped at 50%
  const spike = Math.min(Math.log2(Math.max(x.volumeSpike ?? 1, 1)) / 3, 1); // 8x = full
  const vol = Math.min(Math.max(Math.log10(Math.max(x.volume24hUsd, 1)) - 4, 0) / 3, 1); // $10k=0 .. $10M=1
  const tier = { eligible: 1, watch: 0.5, insufficient: 0.2, ineligible: 0 }[x.tier];
  return Math.round(100 * (0.35 * move + 0.25 * spike + 0.25 * vol + 0.15 * tier));
}
