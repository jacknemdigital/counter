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

## In progress / next
- Workstream B (discovery universe ≥1k tokens, eligibility factors, `/api/universe`, `/api/oracle`).
- Workstream C (frontend V2: exits, splits, locks, activity, market creation flow, onboarding).
- Browser-signed lifecycle via an injected test wallet; publish to Vercel (needs `vercel login`).
