# Manual browser test: wallet flows (devnet)

These steps cover the wallet-signed paths (deposit, order, fill, settle, withdraw, developer rejection) that the automated tests exercise only through the CLI. Use the Phantom or Solflare desktop extension. Mobile wallets are not supported.

## 0. Setup (once)
1. In your wallet's settings, switch the network to **Devnet** (Phantom: Settings → Developer Settings → Testnet Mode → Solana Devnet).
2. You need **two browser profiles** (or two wallets). Call them Wallet A and Wallet B. Give each about 0.2 devnet SOL from https://faucet.solana.com. The public faucet button mints test-USDC but sends no SOL.
3. Run the app: `cd app && cp .env.example .env.local`, put the keeper secret in `KEEPER_KEYPAIR` (the JSON array from `keys/devnet/keeper.json`), then `npm run dev`. Or use the public deployment URL.
4. Optional, for the developer test: import the demo developer wallet, which is on STONK's restricted list. Get its secret in base58 with
   `node -e 'const b=require("bs58");console.log((b.default||b).encode(Uint8Array.from(require("./keys/devnet/demo-developer.json"))))'`
   and use Phantom → Add account → Import private key. This is a throwaway devnet key. Never reuse it.

STONK mint: `6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx`. CLAUDIA mint: `2j5SaS7xy776qCBpyPQbZjyQSAtKiFgrwjfErthnW2ZM`.

## 1. Assessment (no wallet needed)
| Step | Expected |
|---|---|
| Paste the STONK mint under **Token mint** → **Assess** | Name/symbol, price, market cap, liquidity, 24h volume, daily volatility, **eligible: YES**, recommended limits. **Identified developer wallets** lists `5CEb…SAG` (metadata update authority, confirmed). |
| Assess a brand-new pump.fun token (any mint from GeckoTerminal "new pools") | **eligible: NO**, with reasons (pool too young / liquidity / candles). |
| **Market** panel for STONK | Shows the on-chain price and its age, paused = false, leverage, OI, and the restricted list. |

## 2. Funding (Wallet A, then Wallet B)
| Step | Expected |
|---|---|
| Connect the wallet → **Faucet (500 test-USDC)** | A transaction link appears. The wallet's test-USDC balance shows 500. |
| Press Faucet again | Error: "wallet already holds >= 500 test-USDC". |
| **Account** → Deposit `100` → approve in the wallet | free = 100, locked = 0. |

## 3. Peer-to-peer match
| Step | Expected |
|---|---|
| If the price age exceeds 15 min: **Refresh price (keeper)** | A new price transaction. Fills and settles need a price under 900 s old. |
| Wallet A: **Place order** side Long, collateral `50` → approve | The order appears under **Order book → Longs**. Wallet A: free 50, locked 50. |
| Wallet B: on A's long, **Fill (** amount `50` → approve | The order disappears. Both wallets see a position under **My positions** (A long, B short, 50 per side, entry = current price, estimated payout ≈ 50/50). Wallet B: locked 50. |
| Wallet A: try **Withdraw** `100` | Fails with `InsufficientFreeCollateral` (locked funds cannot leave). |
| Wallet A: place another Long `10`, then **Cancel** it | The order disappears. free goes back up by 10. |

## 4. Developer restriction (demo developer wallet)
| Step | Expected |
|---|---|
| Connect the developer wallet | Banner: identified developer, may long but not short. |
| Faucet → Deposit `50` → place a **Long** `20` | Succeeds. |
| Place a **Short** `10` | Fails with **DeveloperShortForbidden** (enforced by the program, not the UI). |
| Wallet A places a Long `10`; the developer presses **Fill (** on it | Fails with **DeveloperShortForbidden**. Filling would make the developer short. |
| Wallet B fills the developer's long, then the developer presses **Settle** | Succeeds. A developer can close a long. |

## 5. Settlement & withdrawal
| Step | Expected |
|---|---|
| **Refresh price (keeper)**, then Wallet A or B presses **Settle** on the position | Position removed. Payouts: long = 50 × (1 + ΔP/P0) clamped to [0, 100], short = 100 − long. The two free balances rise by exactly 100 in total. |
| **Withdraw** the full free balance | Test-USDC returns to the wallet. free = 0. |

Third-party settlement of a non-exhausted position (`NotAuthorizedToSettle`) isn't reachable from the UI, which only offers Settle to the two parties, or to anyone once a side is exhausted. It is covered by `tests/longtail.ts`.

Record each transaction link in the PR or submission if you're using this as evidence. Settlement at a large simulated move is shown by the CLI demo (`deployments/devnet.json`), because the public app only posts live CoinGecko prices.
