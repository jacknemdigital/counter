# Manual browser test: wallet flows (devnet)

These steps cover the wallet-signed paths (deposit, order, fill, settle, withdraw, developer rejection) that the automated tests exercise only through the CLI. Use the Phantom or Solflare desktop extension. Mobile wallets are not supported. The toast goes from "awaiting approval" straight to confirmed or failed, with no separate "submitted" step.

## 0. Setup (once)
1. In your wallet's settings, switch the network to **Devnet** (Phantom: Settings → Developer Settings → Testnet Mode → Solana Devnet).
2. You need **two browser profiles** (or two wallets). Call them Wallet A and Wallet B. Give each about 0.2 devnet SOL from https://faucet.solana.com. The public faucet button mints test-USDC but sends no SOL.
3. Run the app: `cd app && cp .env.example .env.local`, put the keeper secret in `KEEPER_KEYPAIR` (the JSON array from `keys/devnet/keeper.json`), then `npm run dev`. Or use the public deployment URL.
4. Optional, for the developer test: import the demo developer wallet, which is on STONK's restricted list. Get its secret in base58 with
   `node -e 'const b=require("bs58");console.log((b.default||b).encode(Uint8Array.from(require("./keys/devnet/demo-developer.json"))))'`
   and use Phantom → Add account → Import private key. This is a throwaway devnet key. Never reuse it.

STONK mint: `6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx`. CLAUDIA mint: `2j5SaS7xy776qCBpyPQbZjyQSAtKiFgrwjfErthnW2ZM`.

## 1. Discover & assessment (no wallet needed)
| Step | Expected |
|---|---|
| Open `/` (Discover) | Token table with real CoinGecko data. STONK and CLAUDIA are pinned with an **Active** badge. Other rows show Eligible* (pre-screen), Ineligible or Insufficient data. Tabs: All / Counter markets / Eligible / Trending. Column headers sort. |
| Click an Eligible* (not deployed) row | `/trade/<mint>` shows the full assessment (reasons, warnings, limits) and "Not deployed — market creation is operator-only on this deployment". No trade actions. |
| Click STONK | Trade terminal: reference (on-chain) price and spot (CoinGecko) price shown separately, a real candlestick chart (15m/1h/4h/1d) with an "On-chain ref" line, the on-chain order book, and the trade panel. |
| Header **Developers → "2 restricted wallets"** | Dialog lists `5CEb…SAG` (metadata update authority, confirmed) and the demo developer wallet, their on-chain long exposure, and the anonymity caveat. |
| Oracle reads "stale" (amber) | **Refresh price** posts a live keeper price. Fills and settles need a price under 900 s old. |

## 2. Funding (Wallet A, then Wallet B) — Trade panel → **Funds**
| Step | Expected |
|---|---|
| Connect the wallet → **Faucet (test-USDC)** | Toast: awaiting approval / confirmed, with an Explorer link. The nav shows a test-USDC balance of 500. |
| Faucet again | Error: "wallet already holds >= 500 test-USDC". |
| Deposit `100` → approve | Available (free) = 100. |

## 3. Peer-to-peer match
| Step | Expected |
|---|---|
| Wallet A: **Long** → **Place order**, collateral `50` → submit | The order appears in the order book (Longs, Maker "You"). Max loss reads 50 test-USDC and Max payout reads 100 test-USDC. The order shows under **Open orders**. |
| Wallet B: click A's order in the book (loads **Take order**, side Short), amount `50` → submit | Executes immediately. The book empties. Both wallets see the pair under **Positions** (entry = reference price, est. payout ≈ 50). |
| Wallet A: **Funds → Withdraw** `100` | Fails: insufficient free collateral (locked funds cannot leave). |
| Wallet A: place another Long `10`, then **Open orders → Cancel** | The order is removed and free collateral rises by 10. |

## 4. Developer restriction (demo developer wallet)
| Step | Expected |
|---|---|
| Connect the developer wallet on STONK | Selecting Short shows an inline warning: identified developer. |
| Faucet → Deposit `50` → Long → Place order `20` | Succeeds. |
| Short → Place order `10` | Toast: failed — **DeveloperShortForbidden** (rejected by the program). |
| Wallet A places a Long `10`; the developer takes it from the book | Fails with **DeveloperShortForbidden**. Taking it would make the developer short. |
| Wallet B takes the developer's long; the developer presses **Settle** in Positions | Succeeds. A developer can close a long. |

## 5. Settlement, portfolio & withdrawal
| Step | Expected |
|---|---|
| Refresh price, then Wallet A or B → Positions → **Settle** (tooltip: closes both sides) | The position disappears. long = 50 × (1 + ΔP/P0) clamped to [0, 100], short = 100 − long. Free balances rise by exactly 100 in total. |
| Open `/portfolio` | Totals (collateral, available, locked, positions, orders, est. P&L) and balances per market with Deposit/Withdraw. Positions and open orders across markets. Settlement history shows the "not indexed" empty state. |
| Withdraw the full free balance | Test-USDC returns to the wallet. |
| Bottom **Activity** tab | Lists this session's transactions with Explorer links. |

Third-party settlement of a non-exhausted position (`NotAuthorizedToSettle`) isn't offered in the UI. It is covered by `tests/longtail.ts`.

Record each transaction link in the PR or submission if you're using this as evidence. Settlement at a large simulated move is shown by the CLI demo (`deployments/devnet.json`), because the public app only posts live CoinGecko prices.
