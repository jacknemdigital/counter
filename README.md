# Counter: there's always another side

> Peer-to-peer long/short markets for long-tail Solana tokens. **Live beta: https://counter-swart-five.vercel.app** **Public beta on Solana devnet. Experimental, not audited. Collateral is devnet test-USDC with no value.**

Most small-cap Solana tokens can be bought but not shorted, because no perp venue will put up liquidity for them. Counter doesn't either. **Every long is matched by a real short**, both escrow the same collateral in an isolated on-chain market, and the protocol contributes zero capital.

Counter is an **experimental peer-to-peer derivative with perpetual-style exposure and bounded payouts**. It has no expiry and no funding rate. It is not a conventional perpetual futures exchange.

## What you can do
- **Discover markets.** Movers (gainers/losers by interval, volume spikes, trending, new eligible), 1,385 screened Solana tokens with transparent eligibility factors, and liquidity opportunities showing real unmatched orders. Collateral and leveraged notional are shown separately.
- **Spot (read-only).** Real Jupiter mainnet quotes: expected output, minimum received, price impact, fees, route. Transaction preview only; **mainnet execution is disabled**. Works for any token Jupiter routes, including tokens ineligible for derivatives.
- **Derivatives (devnet, test-USDC).** Peer-to-peer longs and shorts: post collateral-backed resting orders (optional limit price enforced on-chain) or take existing ones (several fills batched into one transaction). Exit independently by selling your side at the oracle mark to another trader, split positions for partial exits, voluntary developer commitments, settlement. Payouts are bounded: `long = C ± min(C, C·L·|ΔP|/P0)`, `short = 2C − long`. No funding, no liquidation engine, no fees, no protocol liquidity.
- **Developer transparency.** Wallets that demonstrably control a token are identified and the **program** rejects any order, fill or exit purchase that would make them short. Address-based: anonymous wallets can bypass it.
- **Portfolio.** Derivative equity, escrow, positions, orders, listings, commitments, realized/unrealized P&L reconstructed from on-chain events, and exposure by token, all kept separate from a read-only mainnet spot holdings section.
- **Live markets (10):** BONK, WIF, USELESS, FARTCOIN, MOODENG, POPCAT, GIGA, GOAT, STONK, CLAUDIA. Created only after passing the unchanged risk screen, and priced from 3–14 independent pools.

## How it works
- **Matched pairs.** A long exists only when a short takes the other side. Both escrow equal collateral in an isolated per-market vault, so no payout can exceed the pair's escrow.
- **Oracle (trusted).** A disclosed keeper posts a liquidity-weighted median across independent DEX pools (CoinGecko on-chain data), refuses when they disagree, records sources and divergence, and is subject to a stale-price guard and circuit breaker. Prices auto-refresh while a market is viewed. It is not a decentralized oracle.
- **Market creation.** The server re-runs the full assessment; a delegated, rate-limited market-creator key creates the market with the assessed limits and developer list, and cannot alter markets afterwards.

## Devnet deployments
| | V2 (current) | V1 (fallback, tag `v1.0`) |
|---|---|---|
| Program | [`CShwrxef7YhBNt9fnxPFXSuqFwFcSawjgEoC3NA4GBLj`](https://explorer.solana.com/address/CShwrxef7YhBNt9fnxPFXSuqFwFcSawjgEoC3NA4GBLj?cluster=devnet) | [`39u7rnDLLzYiB18zLGWYC5vrSq1My6aDNDwZEecyriEf`](https://explorer.solana.com/address/39u7rnDLLzYiB18zLGWYC5vrSq1My6aDNDwZEecyriEf?cluster=devnet) |
| Markets | STONK `EX8y2KrQ…dJWdK`, CLAUDIA `4yk3Mkyd…MYMh` | STONK `GUwYvMTp…cdjdn`, CLAUDIA `2NHYdDSK…GLd` |
| Evidence | [`deployments/devnet-v2.json`](deployments/devnet-v2.json) | `deployments/devnet.json` on `main` |

Shared: test-USDC mint `GTarvd4g27QzYhnJjvagGTvrFHQuY5zQrkyUAKZxyPiv`; keeper (oracle, market creator, test-USDC mint authority) `D1Nq6ej3kpi47ej25Hnee7jitSjEagrM9HSnBxNgWeLS`; V2 config `7TBMALCBfkwAwCAVNr67PF7TL8ku3RH7p9n81GmFWvPT`.

V2 evidence on Explorer includes a **browser-signed lifecycle**: deposit, post long, take as short, list the long, buy it at mark, settle. It also includes keeper market creation, a transfer that left the counterparty unaffected, a split with partial exit, and on-chain rejections of developer shorts, developer short-side purchases and early exit from a committed long.

## Repository
| Path | What |
|---|---|
| `programs/longtail` | Anchor program (crate name `longtail`; product name Counter) |
| `tests/longtail.ts` | 15 localnet integration / adversarial tests (re-run and passing at the V3 release) |
| `model/accounting.ts` | executable accounting model (20,512 checks) |
| `intel/` | CoinGecko client, universe crawler, eligibility screen, multi-pool oracle, developer identification |
| `app/` | Next.js app: Discover, Trade, Portfolio; server routes hold only the keeper key |
| `scripts/demo.ts` | operator / keeper / demo CLI |
| `e2e/` | browser-signed test tooling (injected Wallet Standard test wallet) |
| `docs/` | architecture, V2 status, eligibility, threat model, beta readiness, Vercel deploy |

## Run
Prerequisites: Rust, Solana CLI (Agave 4.x), Anchor 1.2.2 (`avm`), Node 22.
```bash
npm install
npm test                         # anchor test --validator legacy (15)
cargo test -p longtail --lib     # payout math + stress (3)
npm run test:intel               # eligibility / oracle fixtures (19)
npx ts-node -O '{"module":"commonjs"}' model/accounting.ts   # accounting model
npm run crawl                    # refresh intel/data/universe.json (~120 CoinGecko requests)

cd app && npm install && cp .env.example .env.local   # set KEEPER_KEYPAIR (+ optional SOLANA_RPC_URL)
npm run build && npm start
```
Optional server-side env: `COINGECKO_PRO_API_KEY` / `COINGECKO_DEMO_API_KEY` (public GeckoTerminal otherwise) and `SOLANA_RPC_URL` (a private devnet RPC is recommended for public traffic). Deploying: [docs/DEPLOY_VERCEL.md](docs/DEPLOY_VERCEL.md).

## Trust assumptions & limitations
- The keeper is trusted for prices (multi-pool aggregated, divergence-checked, circuit-broken) and for creating markets within parameter bounds. Neither the keeper nor the market admin has any instruction that moves user funds. If the oracle goes silent, or a pause lasts longer than the refund window (at most 30 days), anyone can unwind positions at entry.
- Developer identification is address-based, so **anonymous wallets can bypass it**. Commitments are not a guarantee against rug pulls or manipulation.
- Exits need a buyer, and a side can't be transferred when its equity is below 25% of its collateral. Splits can shift at most 0.000001 test-USDC per split through rounding. There are no fees.
- Public devnet RPC rate limits affect the activity feed. Configure `SOLANA_RPC_URL` for real traffic.
- Details: [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md), [docs/V2_STATUS.md](docs/V2_STATUS.md), [docs/BETA_READINESS.md](docs/BETA_READINESS.md).

## Attribution
Built with Anchor (Apache-2.0), SPL Token, @solana/web3.js, Solana wallet-adapter, Next.js, lucide-react (ISC), TradingView lightweight-charts (Apache-2.0), and the CoinGecko / GeckoTerminal on-chain API. No protocol code was reused from other perp projects; ProtoPerps has no license, and Percolator and solana-labs/perpetuals are pool-based designs. License: Apache-2.0.
