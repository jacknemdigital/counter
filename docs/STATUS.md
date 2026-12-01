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
- **Devnet SOL**: the faucet is rate-limited for wallet `HYo4TrAv19Qtdp8Vq8iCHGbm9YZPfiwjxUnH1N5UTUeA`. About 4–5 SOL is needed (program rent about 1.65 SOL, plus the deploy buffer and demo accounts).
- The hackathon page doesn't show official submission requirements (FAQ answers hidden). Check them after registering.

## Next
1. Fund the wallet, then `anchor deploy --provider.cluster devnet`, then `CLUSTER_URL=https://api.devnet.solana.com npm run demo -- full-demo markets/STONK.json` (and CLAUDIA). Record the evidence below.
2. Point the UI env at devnet and record the demo video.

## Devnet evidence
_Not yet deployed._ Program ID (keypair in `target/deploy`): `39u7rnDLLzYiB18zLGWYC5vrSq1My6aDNDwZEecyriEf`.
