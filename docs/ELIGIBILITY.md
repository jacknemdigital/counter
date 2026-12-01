# Counter Eligibility Screen v2

Eligibility is a transparent, factor-by-factor screen. It is **not** a safety rating, not an audit, and **not** a signal of counterparty demand: a market still needs an opposing trader to match.
There is no composite score; each factor is pass / warn / fail / unknown with its value shown.

| Factor | Pass | Warn | Fail |
|---|---|---|---|
| Spot liquidity (sum of seen pools) | >= $50k | $20k-$50k | < $20k |
| Liquidity reliability | not (>95% in one pool with <2 pools) | >95% in single pool | - |
| Trading activity | 24h vol >= $25k (and >= 50 txns) | < 50 txns | vol < $25k |
| Pool age (deepest) | >= 7d | - | < 7d |
| Market cap (circulating only) | $100k-$250M | only FDV available (never substituted) | outside band |
| Price-source quality | >= 2 pools with >= $10k | 1 pool | 0 pools |
| Price divergence | <= 3% | 3-10% | > 10% |
| Mint authority | revoked | present | - |
| Freeze authority | revoked | - | present (balances can be frozen) |
| Token program | spl-token | token-2022 | transfer-fee / permanent-delegate / non-transferable / hook extensions |
| Volatility | computed in full assessment from hourly candles | | |

Tier: any fail -> `ineligible`; missing price or liquidity -> `insufficient`; >= 2 warns -> `watch`; else `eligible`. Unknown factors never fail but are shown.

The crawler screen (`npm run crawl`) uses pool-feed data only. The full `assess()` adds candle volatility, freshness and the on-chain limit derivation. Oracle aggregation (`intel/src/oracle.ts`) uses a liquidity-weighted median of pools >= $10k, drops >5% outliers, and requires 2 pools within 3% (or one pool >= $250k, flagged single-source). CoinGecko's token price derives from the same pools, so it is a cross-check, not an independent source.

## Activity score (ranking input only)

`activityScore` (0-100) = 100 x (0.35 x move + 0.25 x spike + 0.25 x vol + 0.15 x tier), where
move = min(|24h change| / 50%, 1); spike = min(log2(max(volumeSpike, 1)) / 3, 1) with volumeSpike = h1 volume / (h24 volume / 24); vol = clamp((log10(24h volume USD) - 4) / 3, 0, 1); tier = 1 eligible, 0.5 watch, 0.2 insufficient, 0 ineligible.
It ranks attention, not quality or safety. `liquidityChangePct` compares only against the previous crawl snapshot and is null when none exists.
