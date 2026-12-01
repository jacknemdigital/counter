# Interfaces

Source of truth: `programs/longtail/src/lib.rs`, IDL `target/idl/longtail.json`, TS types `target/types/longtail.ts`, PDA helpers `scripts/client.ts`.

## Units
| Value | Representation |
|---|---|
| Collateral | SPL token amount, 6 decimals (devnet **test-USDC**, minted by operator — not real USDC) |
| Price | `u64` USD × 1e12 (`toPrice`/`fromPrice` in `scripts/client.ts`) |
| Leverage | bps, 10_000 = 1x, on-chain max 30_000 |
| Time | unix seconds from Solana `Clock` |

## PDAs (seeds)
- Market: `["market", token_mint, collateral_mint]` — `token_mint` is the reference token's **mainnet** mint (identifier only; never transferred)
- Vault: `["vault", market]` (SPL token account, authority = market PDA)
- UserAccount: `["user", market, owner]` — per-market balances `free`, `locked`
- Order: `["order", market, owner, nonce_u64_le]`
- Position: `["position", market, position_id_u64_le]` (`position_id = market.position_count` at fill time)
- ProgramData (for `initialize_market`): `[program_id]` under `BPFLoaderUpgradeab1e11111111111111111111111`

## Instructions
| ix | signer | effect |
|---|---|---|
| `initialize_market(MarketParams)` | program upgrade authority | create market + vault |
| `update_market_params`, `set_paused(bool)`, `set_restricted(Vec<Pubkey> ≤8)` | market.authority | config only; cannot move funds |
| `update_price(u64)` | market.oracle_authority | sets price/ts; move > `max_price_move_bps` ⇒ `paused=true` |
| `deposit(amount)` | owner | wallet → vault; `free += amount` (creates UserAccount) |
| `withdraw(amount)` | owner | `free -= amount`; vault → wallet |
| `place_order(nonce, Side, collateral, limit_price)` | owner | `free → locked`; Short rejected if owner restricted |
| `cancel_order()` | order owner | remaining `locked → free`, order closed |
| `fill_order(amount)` | taker | taker `free → locked`; creates Position at oracle price; rejects if resulting short owner is restricted, self-match, stale/paused price, OI cap |
| `settle_position()` | either party, or anyone if one side's payout is 0 | both sides `locked -= C; free += payout`; position closed |
| `refund_stale_position()` | anyone, after `refund_after_secs` of oracle silence | each side gets C back |

Payout: `delta = min(C, C·L·|P−P0| / P0)`; long = C ± delta; short = 2C − long. Integer math, u128.

## Errors (Anchor codes 6000+)
InvalidParams, Unauthorized, InvalidAmount, InvalidPrice, StalePrice, MarketPaused, InsufficientFreeCollateral, BelowMinimum, AboveMaximum, DeveloperShortForbidden, OrderOverfill, SelfMatch, LimitPriceNotMet, OpenInterestCap, NotAuthorizedToSettle, OracleNotAbandoned, TooManyRestricted, MathOverflow, AccountingViolation.

## Market config (`markets/<SYMBOL>.json`, produced by `npm run assess -- <mint> --write`)
`{ tokenMint, name, symbol, source, assessment: { eligible, reasons[], warnings[], metrics{...}, limits{ leverageBps, minCollateralUsdc, maxOrderCollateralUsdc, maxOpenInterestUsdc, maxStalenessSecs, maxPriceMoveBps, refundAfterSecs } }, developers: [{address, role, confidence: "confirmed"|"likely", evidence}], restricted: string[] }`

## Intel module (server-side only)
`intel/src/assess.ts#assessMint(mint)` → MarketConfig. `intel/src/coingecko.ts` getToken/getPools/getHourlyCandles (cached, rate limited; key from `COINGECKO_PRO_API_KEY` / `COINGECKO_DEMO_API_KEY`, else public GeckoTerminal).

## Test fixtures
`tests/longtail.ts` (program, localnet), `intel/test/eligibility.test.ts` (deterministic synthetic pools/candles).
