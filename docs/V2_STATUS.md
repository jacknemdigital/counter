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

## Tests (last run)
- `anchor test --validator legacy`: **14 passing** (10 V1 regression + 4 V2: transfer entitlement preservation, transfer guards, split / partial exit, commitment lock; the market-creation test was extended).
- `cargo test -p longtail --lib`: 3 passing (spec example, bounded/conserving extremes, stress −90% / +100% / +500%).
- `model/accounting.ts`: 20,512 checks passing (conservation, locked attribution, entitlement preservation, split rounding, randomized multi-user lifecycles).

## In progress / next
- Workstream B (discovery universe ≥1k tokens, eligibility factors, `/api/universe`, `/api/oracle`).
- Workstream C (frontend V2: exits, splits, locks, activity, market creation flow, onboarding).
- Browser-signed lifecycle via an injected test wallet; publish to Vercel (needs `vercel login`).
