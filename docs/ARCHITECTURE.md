# Architecture

## What it is (and isn't)
An **experimental peer-to-peer derivative with perpetual-style exposure**: positions have no expiry and track a reference price, but there is no funding rate, no mark/index separation, no cross-margin and no continuous price discovery. Every position is a matched pair of a long and a short trader who each escrow the same collateral `C`. It is **not** a complete perpetual futures exchange.

```
 CoinGecko on-chain API ──► intel/ (eligibility, limits, dev wallets) ──► markets/X.json
        │                                                                     │
        └──► keeper (scripts/demo.ts push-price / app API) ── update_price ──►│
                                                                              ▼
 Trader wallets ── deposit / place_order / fill_order / settle / withdraw ──► longtail program (Solana)
                                                                              │ per-market PDA + vault
```

## Infrastructure decision (Phase 0)
| Candidate | Finding | Decision |
|---|---|---|
| notandruu/protoperps-solana | **No license file / no SPDX** ⇒ all rights reserved; also 50x leverage + market-maker bot | Not reused (legal blocker) |
| aeyakovenko/percolator(-prog) | Apache-2.0, but ~18k-line single-file engine built around insurance/backing pools and LP matchers | Not reused: model conflicts with "no protocol pool"; adaptation cost too high |
| solana-labs/perpetuals | Pool/LP-based, no clear license | Not reused |
| Fallback (prompt §5) | Minimal Anchor program, fully collateralized | **Chosen** |

Reused open-source components: Anchor framework (Apache-2.0), SPL Token, @solana/web3.js, Solana wallet-adapter (Apache-2.0), CoinGecko/GeckoTerminal APIs. No protocol code was copied from the candidate repositories.

## Program (`programs/longtail/src/lib.rs`)
- **Isolated markets**: market PDA `["market", token_mint, collateral_mint]` owns its own vault; user balances are per-market PDAs; every account constraint ties accounts to their market (`has_one = market`, PDA seeds).
- **Collateral states**: `free` (withdrawable) and `locked` (resting orders + open positions). Only `free` can be withdrawn or re-used, so collateral cannot be double-spent.
- **Matching**: on-chain resting orders (maker escrows on placement). A taker fills any amount ≤ remaining; fill creates a `Position` with equal `C` per side at the current oracle price. Off-chain discovery is just `getProgramAccounts`; there is no off-chain matcher with custody.
- **Bounded payout**: `delta = min(C, C·L·|P−P0|/P0)`, `long = C ± delta`, `short = 2C − long`. Long + short = 2C exactly; no claim can exceed the pair's escrow, so price gaps cannot create bad debt. Leverage capped at 3x on-chain (configs use 1–2x).
- **Closing**: either counterparty can settle the whole pair at a fresh oracle price at any time (this force-closes the other side too — a documented MVP simplification). Anyone can settle once one side's payout is 0 (bounded-loss "liquidation"). No unbacked exposure is ever left open.
- **Developer restriction**: per-market list (≤8). A restricted wallet can never be the short owner of a position: checked at `place_order` (Short) and at `fill_order` against whoever ends up short (covers the taker path and makers flagged after placing an order). There is no position-transfer instruction. Longs, cancellations, settlement and withdrawals remain allowed.
- **Oracle**: a disclosed trusted updater (`oracle_authority`) pushes prices. Fills and settlement require a non-stale price (`max_staleness_secs`) and an unpaused market. A single update moving more than `max_price_move_bps` auto-pauses the market for authority review. If the oracle is silent for `refund_after_secs`, anyone can unwind positions at entry (each side gets `C` back), so the authority cannot freeze funds forever.
- **Admin powers**: market authority can change limits/oracle/pause/restricted list. It has **no instruction that moves user funds**. Market creation is restricted to the program upgrade authority to stop PDA squatting.
- **Fees**: none (explicit; conservation therefore has no fee term).

## Market intelligence (`intel/`)
CoinGecko on-chain endpoints: `/networks/solana/tokens/{mint}`, `/tokens/{mint}/pools`, `/pools/{pool}/ohlcv/hour`, `/networks/solana/pools` (discovery). Cached on disk, rate limited; API key optional and server-side only.
Eligibility (pure function, `intel/src/eligibility.ts`): liquidity ≥ $50k, 24h volume ≥ $25k, market cap $100k–$250M, deepest pool ≥ 7 days old, ≥ 72 of 168 hourly candles, last candle < 3h, daily volatility ≤ 35%, deepest-two-pool divergence ≤ 5%. Limits: max order = 1% of liquidity (≤ 5k), OI cap = 5% (≤ 50k), leverage 2x only if daily vol < 8%, circuit breaker ≈ 3 daily σ.

## Developer identification (`intel/src/developer.ts`)
Evidence, in order: manual disclosure registry (`intel/data/developers.json`), current SPL mint/freeze authority, Metaplex metadata update authority (launchpad-shared authorities such as pump.fun excluded), and the fee payer of the oldest transaction on the mint ("likely", bounded to 3k signatures). Up to 8 addresses go on-chain, confirmed first.

## Trust assumptions
1. Oracle updater (operator key) is trusted to post honest prices. CoinGecko data is not a trustless oracle.
2. Market authority is trusted to configure limits and the restricted list honestly (it cannot take funds).
3. Developer attribution is best effort; anonymous wallets bypass it.
