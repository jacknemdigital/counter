# Counter V3: status (hackathon completion)

Branch: `redesign` (local only; v2 auto-deploys production). V1 fallback: tag `v1.0`. V2 program unchanged.

## Already done before V3 (reused)
- Read-only Jupiter spot quotes (Spot/Derivatives selector, routes, preview, execution disabled).
- Dependency-free SVG chart with cached candles, retries and stale-response protection (WebKit 18/18, Chromium 19/19).
- GMGN-style bottom panel: public Trades ledger (opened at / closed at / PnL), Top Traders, wallet filter.
- On-chain enforced limit price on resting orders (`place_order(limit_price)`).

## V3 workstreams
- A (Sonnet): oracle freshness (auto-refresh on view + keeper loop), 5s chain polling, activity invalidation, Markets statuses, liquidity opportunities, Movers.
- B (Sonnet): limit-order UX, price alerts with manual exit (no protocol SL/TP), shareable order/listing links, Portfolio completion, watchlist + in-app notifications.
- Orchestrator: market activation, browser-signed verification, demo workflow.

## Markets activation log (2026-12-01)
Screened with the unchanged rules (circulating market cap $100k–$250M, liquidity, volume, age, volatility, pool divergence):
- **Activated (8 + 2 existing = 10 live):** BONK $188M, WIF $136M, USELESS $90M, FARTCOIN $84M, MOODENG $29M, POPCAT $27M, GIGA $13M, GOAT $12M, plus STONK and CLAUDIA. Each got a live multi-pool price (3–14 pools, divergence 62–269 bps).
- **Rejected:** PONKE, MEW, BOME, PNUT and CHILLGUY (pool price divergence 1,276–6,887%); FWOG (24h volume $6k, 2 hourly candles). Spot quotes still work for these.

## Verification (2026-12-01)
- **Browser-signed on BONK (WebKit, injected Wallet Standard test wallet, not Phantom):** deposit, two resting longs, post plus cancel, batched take (two `fill_order` in one tx), split, list exit, buy listing (transfer), commit lock (holder Settle disabled), counterparty settle, withdraw. All confirmed; signatures are in `deployments/devnet-v2.json`. Restricted developer short is disabled in the UI on STONK (on-chain rejection is in the earlier evidence). Portfolio reconciles: free 65 / locked 15.
- **Charts:** 20/20 cycles rendered across 8 new markets (intervals, reload, back/forward, rapid switching).
- **Spot quotes:** BONK, WIF, POPCAT, GOAT, and PONKE (spot only).
- Not exercised: price-alert firing, order-fill notifications, keeper-loop long run, real Phantom extension.
