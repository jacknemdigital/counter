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

## Markets activation log
(see below)
