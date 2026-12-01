# Status (updated 2026-12-01)

## Done
- Phase 0: ProtoPerps has no license (not reusable); Percolator (Apache-2.0) is an insurance/backing-pool design and too large to adapt. Chose the fallback minimal Anchor program. See ARCHITECTURE.md.
- Phase 1: full matched lifecycle on localnet (create → deposit ×2 → long → short fill → lock → price → settle → withdraw, vault ends at 0).
- Phase 2: CoinGecko intel (discover / assess / limits), developer identification, on-chain developer short restriction, market configs `markets/CLAUDIA.json`, `markets/STONK.json`.
- Security review fixes: market creation gated to the upgrade authority; fully filled orders closable; pause-forever refund path; refund window capped at 30 days.
- Phase 3 UI (`app/`): `npm run build` passes. On localnet, `/api/assess`, `/api/create-market`, `/api/push-price` and `/api/faucet` were verified with real transactions. Browser wallet-signed flows (deposit/order/fill/settle in the UI) were **not** exercised; the same instructions are verified through the CLI demo and tests. Mobile wallet adapter is stubbed (desktop wallets only).
- Scripted demo `npm run demo -- full-demo markets/STONK.json` passes on localnet with a live CoinGecko entry price.

## Tests (last run 2026-12-01)
- `anchor test --validator legacy`: **10 passing / 0 failing**. Covers: lifecycle and conservation, insufficient opposing collateral, partial fill / overfill / double fill / closed order, cancel by non-owner, self-match (blocked by Anchor's duplicate-account guard), developer long OK / short order rejected / taking the short side rejected / flagged-after-order rejected / developer closes long, ±large moves bounded, permissionless liquidation only when exhausted, unauthorized price/pause/restricted updates, circuit-breaker pause, stale price blocks fill and settle, refund after oracle silence, refund after long pause, market-creation squatting, refund cap, cross-market isolation, unauthorized withdrawals.
- `cargo test -p longtail --lib`: 2 passing (spec example, bounded/conserving across extremes).
- `npm run test:intel`: 6 passing.
- Untested: invalid signature (enforced by the Solana runtime), behaviour under real devnet congestion.

## Blockers
- The hackathon page doesn't show official submission requirements (FAQ answers hidden). Check them after registering.

## Submission prep (2026-12-01)
- Secret scan: no keys, credentials or env files are tracked or in history (`keys/`, `*.keypair.json`, `.env*.local`, `target/` ignored).
- Public-deploy hardening: the web app now holds only the **keeper** key `D1Nq6ej3kpi47ej25Hnee7jitSjEagrM9HSnBxNgWeLS` (oracle authority of both markets + test-USDC mint authority; moved on-chain, txs in `deployments/devnet.json`). Market creation needs `ENABLE_CREATE_MARKET=true` plus the upgrade key (local only). The faucet mints test-USDC only, once per wallet. The CoinGecko cache is serverless-safe. Verified on devnet in public mode (create-market refused, price push OK, faucet OK then refused). No secrets in `.next/static`.
- Docs: README, `docs/TESTING_UI.md`, `docs/DEMO.md`, `docs/SUBMISSION.md`.

## Frontend redesign (2026-12-01)
- Discover / Trade / Portfolio terminal (Inter, dark token system, lucide icons, lightweight-charts with real CoinGecko OHLCV). New read-only routes: `/api/discover`, `/api/tokens`, `/api/ohlcv`, `/api/config`. Transaction wiring is unchanged (moved to `app/src/lib/tx.ts`, diffed against the old handlers).
- Fixed: `app/src/idl` was stale (it predated `paused_at`), so the earlier UI decoded market accounts wrongly. It now matches `target/idl`.
- Verified: production build passes; pages return 200; public mode reports create-market disabled; no secrets in `.next/static`; visual review at 1440×900 and 1280×800. Wallet-signed flows are still untested in a browser (see TESTING_UI.md).

## Next (manual)
1. Run docs/TESTING_UI.md in a browser with Phantom.
2. Create the public GitHub repo `counter` and push; deploy `app/` (Vercel, root `app`, env per README).
3. Record the demo video; fill links in docs/SUBMISSION.md; submit.

## Devnet evidence
Deployed on 2026-12-01. The full demo passed on devnet. See the README table and `deployments/devnet.json`. Program `39u7rnDLLzYiB18zLGWYC5vrSq1My6aDNDwZEecyriEf`, test-USDC `GTarvd4g27QzYhnJjvagGTvrFHQuY5zQrkyUAKZxyPiv`, markets STONK `GUwYvMTpYE9C2fzXobNGXTz4j5qwUNGUTYT98RQdcjdn` and CLAUDIA `2NHYdDSK2hkSE85ik9PKUMu55mar4zVtLCNpYDvFyGLd`. Program keypair: `target/deploy/longtail-keypair.json` (gitignored; back it up). Demo wallets: `keys/devnet/` (gitignored).
