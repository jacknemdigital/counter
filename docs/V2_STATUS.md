# Counter V2: status

Branch `v2`. The V1 fallback is tag `v1.0` on `main`: program `39u7rnDLLzYiB18zLGWYC5vrSq1My6aDNDwZEecyriEf` with its own markets and evidence (`deployments/devnet.json`). V1 is untouched.

## Devnet
- V2 program `CShwrxef7YhBNt9fnxPFXSuqFwFcSawjgEoC3NA4GBLj`. Config `7TBMALCBfkwAwCAVNr67PF7TL8ku3RH7p9n81GmFWvPT` (collateral = test-USDC `GTarvd…yPiv`, market creator = keeper `D1Nq…WeLS`).
- Evidence: `deployments/devnet-v2.json` (deploy, upgrade, config, the STONK V2 market, the full v2-demo run with landed rejections).
- Program keypairs are backed up in `keys/devnet/longtail-v{1,2}-program-keypair.json` and `~/.config/solana/counter-v{1,2}-program-keypair.json`, all gitignored.

## Decisions
| Topic | Decision |
|---|---|
| Independent exits | **Transfer at mark.** `list_exit`, then `take_exit`. The buyer pays the side's equity E at a fresh oracle price; the ledger moves are buyer.free −= E, buyer.locked += C, seller.locked −= C, seller.free += E. The pair's escrow and the counterparty's terms are untouched. The listing is refused when E < 25% of C, which caps the buyer's effective leverage at about 7× worst case. The seller can set a minimum and the buyer a maximum. With no buyer, the existing settle path remains. |
| Partial exit / reduction | `split_position` (either owner), then list the split part. Rounding effect is at most 1 micro-unit. |
| Developer commitments | `commit_lock(until)` on a long, extend-only, at most 365 days. While locked, the holder can't settle or transfer. The counterparty can still settle, and exhausted or abandoned-oracle paths still apply. It is not a rug-pull guarantee. |
| Developer rule on new paths | A restricted wallet can't buy a short side. It may buy longs. |
| Market creation | Config PDA (upgrade authority only) names a **market creator** (the keeper service). The creator can create markets for eligible tokens, with the assessed developer list set at creation. The market authority is always the config admin, so the creator can't modify markets afterwards. The collateral mint is fixed by config, and PDA seeds give one canonical market per token. |
| Oracle | The keeper aggregates multiple pools (liquidity-weighted median, outlier exclusion, ≥2 independent pools or one deep pool). `update_price` records `conf_bps` and `sources`. Markets record a pause reason. It is still a trusted keeper, not a decentralized oracle. |
| Fees | None (explicitly 0). |

## Verification of transfer and partial-exit safety
- **Transfer:** the counterparty's entitlement is unchanged **exactly**. `take_exit` changes only the side owner and moves funds between buyer and seller. C, P0 and L are untouched. Verified by the integration test (the counterparty's final free balance equals its no-transfer entitlement) and by 20k model checks across −100% to +999× moves and 0.5× to 3× leverage.
- **Split:** total collateral is conserved exactly. Each split can shift at most **1 micro-unit (0.000001 test-USDC)** between the two sides because of floor rounding, in either direction depending on price. Each split needs its own transaction and costs far more than that in fees, so this is disclosed rather than exploitable.
- **Locks across exits:** a locked long can't be listed or taken, and a listing made *before* the lock can't be taken after it. A split piece inherits `lock_until`. The counterparty may still split or settle. (Test: "V2 adversarial".)
- **Restrictions across exits:** a restricted wallet can't buy a short side, and no wallet can hold both sides of one position (`SelfMatch`). Settlement and refund paths are unchanged.

## Tests (last run)
- `anchor test --validator legacy`: **15 passing** (10 V1 regression + 5 V2, including the combined lock/split/transfer adversarial test,: transfer entitlement preservation, transfer guards, split / partial exit, commitment lock; the market-creation test was extended).
- `cargo test -p longtail --lib`: 3 passing (spec example, bounded/conserving extremes, stress −90% / +100% / +500%).
- `model/accounting.ts`: 20,512 checks passing (conservation, locked attribution, entitlement preservation, split rounding, randomized multi-user lifecycles).

## Market Movers & Liquidity Opportunities (added requirement)
Data (Workstream B): gainers/losers by interval, volume spikes, liquidity changes between real snapshots, new eligible tokens, and a documented `activityScore` built from real market fields. Frontend: combines that with real on-chain unmatched long/short collateral to rank opportunities. It clearly separates eligible tokens, deployed markets and immediately executable exposure. No pooled vaults, strategies or market making.

## Discovery (Workstream B), done
- 1,385 unique real Solana tokens from 121 CoinGecko on-chain API requests and 14 mainnet RPC batches (`intel/data/universe.json`, snapshot 2026-12-01 22:13 UTC). Tiers: 39 eligible, 86 watch, 1,258 ineligible, 2 insufficient data.
- Factor-based screen (docs/ELIGIBILITY.md), `activityScore`, Movers views (gainers/losers by interval, volume spikes, liquidity changes once a second snapshot exists, new eligible). Multi-pool oracle aggregation (`intel/src/oracle.ts`). 19 intel tests passing.

## Frontend V2 (Workstream C), done
- Discover: real stats strip, Market Movers & Opportunities module (opportunities ranked by real on-chain unmatched collateral plus activity), 1,385-token table with views, search, watchlist and factor drawer.
- Trade: market selector, reference vs spot price, oracle sources and divergence, create-market flow for eligible tokens, order book plus "Positions for sale", Take (batched across orders) vs Post, sell/split/settle/commit actions, Trades/Oracle/Developers tabs from on-chain events.
- Portfolio: equity-based totals (free + side equity; locked is shown as escrow), positions across markets, history from events. Onboarding checklist.
- Performance: one cached server route `/api/chain` (5s TTL, in-flight dedupe, optional private `SOLANA_RPC_URL`) replaced about 10 parallel browser RPC scans per 15s, which had caused 429s on the public devnet RPC. Measured: first call 0.48s, cached 0.003s.

## Browser-signed lifecycle (verified 2026-12-01)
Done in Chromium through the real app UI and wallet-adapter path, using an injected Wallet Standard test wallet (e2e/). All transactions are on devnet; see `deployments/devnet-v2.json`:
the keeper created the CLAUDIA market via `/api/create-market`, A deposited and posted a long, B deposited and took it as short, A listed the long, C deposited and bought it at the mark, and B settled the pair. The developer short was blocked in the UI with an explanation. The on-chain rejection is in the v2-demo evidence.
Bugs found and fixed: RPC rate limiting (see above); the activity route attributed events to the wrong signatures because batch RPC responses are unordered (it now reads the signature from each transaction).
Not covered in-browser: split, commit lock and multi-order batched take (those instructions are covered by integration tests and the CLI v2-demo). Real Phantom on devnet hasn't been tried.

## Public beta preparation (2026-12-01)
See docs/BETA_READINESS.md. Fixes: user-paid faucet (keeper cost 0), price-push throttle (on-chain interval of 120s) plus dedupe, market-creation limits and keeper balance floor, activity route shared compute / tx cache / 15s budget, stale-state error mapping plus refresh-on-failure plus order-book data age warning, `.vercelignore`. Keeper topped up to 0.897 SOL. README and SUBMISSION rewritten for V2.

## Next
- Deployed: https://counter-swart-five.vercel.app (see docs/BETA_READINESS.md, production smoke test).
- Frontend visual pass once reference designs are provided.
- Second universe snapshot to populate liquidity changes.
