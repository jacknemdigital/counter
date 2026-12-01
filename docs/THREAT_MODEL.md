# Threat model & known limitations

| # | Risk | Status / mitigation |
|---|---|---|
| 1 | Oracle updater posts a false price to favor one side | **Open (trusted).** Disclosed. Circuit breaker pauses on large single moves; staleness check; keeper refuses updates when CoinGecko token price and deepest pool diverge > 5%. Not manipulation-proof. |
| 2 | Spot price manipulation of a thin pool then settling at the manipulated price | **Partially mitigated.** Eligibility requires liquidity/volume/age; position and OI caps scale with liquidity; circuit breaker. A patient manipulator with capital can still move a long-tail price. |
| 3 | Developer shorts own token via an unidentified wallet | **Open, inherent.** Address-based restriction only covers identified wallets. We never claim all developers are blocked. |
| 4 | Developer shorts via a restricted-list wallet | **Mitigated on-chain**: `place_order` (Short) and `fill_order` (short owner) both check; covered by tests incl. "flagged after order placed". No transfer instruction exists. |
| 5 | Payouts exceed collateral / bad debt from gaps | **Eliminated by design**: bounded payout, `long + short == 2C` asserted in program; unit + integration tests. |
| 6 | Double-spend of collateral / withdrawing locked funds | **Mitigated**: free/locked accounting, checked math; tests. |
| 7 | Double fill / overfill / replay | **Mitigated**: `remaining` decremented atomically, overfill rejected, cancelled orders closed, Solana tx replay protection. Tests. |
| 8 | Cross-market drain | **Mitigated**: per-market vault + PDA seeds + `has_one = market`. Tests. |
| 9 | Market PDA squatting with hostile oracle | **Mitigated**: `initialize_market` requires program upgrade authority. Test. |
| 10 | Authority freezes funds by pausing forever / abandoning oracle | **Mitigated**: `refund_stale_position` after `refund_after_secs` of oracle silence. Pause alone (with fresh prices) can still block settlement until unpaused — authority trust. |
| 11 | Counterparty forced out early | **By design (MVP)**: either side can settle the pair at the current price; documented. |
| 12 | Upgrade authority upgrades the program maliciously | **Open (devnet).** Single operator key. |
| 13 | Rounding | Payout delta truncates toward zero; short gets exact remainder ⇒ conservation exact. |
| 14 | Key held by the web app server | **Mitigated:** the public app holds only the keeper key (oracle + test-USDC mint authority), not the upgrade authority. Market creation is disabled unless `ENABLE_CREATE_MARKET=true` (local operator only). The faucet mints test-USDC only, once per wallet. A compromised keeper could still post false prices (see #1). Devnet only. |

Not audited. Not for real funds.
