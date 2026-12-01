# Public beta readiness (verified 2026-12-01)

| Check | Result | Evidence / action |
|---|---|---|
| Fresh wallet onboarding | **Pass** | A brand-new wallet with 0 SOL gets a clear "get devnet SOL at faucet.solana.com" message. With SOL: the onboarding panel appears, then "Get test-USDC" (browser-signed, user-paid), then the first deposit, then the panel hides. A second faucet request is refused. |
| Faucet sustainability | **Fixed then pass** | The faucet now returns a transaction the **user** pays for (fee + token-account rent). The keeper only co-signs the mint. Measured keeper cost per faucet use: **0 SOL** (before: about 0.002 SOL per new wallet, which ~140 users would have drained). |
| Market creation abuse | **Fixed then pass** | Server re-assessment (must be eligible). Best-effort limits: 3 per client per hour and a 20s global spacing. Hard limits: on-chain cap `MAX_AUTO_MARKETS` (25), a keeper balance floor (`KEEPER_MIN_SOL`, 0.05), and PDA uniqueness so duplicates are impossible. The creator key can't alter markets. Verified: duplicate refused, spacing returns 429, invalid input returns 400. |
| Keeper SOL | **Pass (monitor)** | Keeper 0.897 SOL after a top-up. Price pushes are throttled per market by the on-chain last update (120s) and deduplicated. Worst-case abuse with 25 markets is about 0.09 SOL/day; normal use is far lower. Market creation costs about 0.007 SOL per market (one-time, capped). Check with `solana -u devnet balance D1Nq6ej3kpi47ej25Hnee7jitSjEagrM9HSnBxNgWeLS`; top up from the operator (1.41 SOL left). |
| RPC under concurrency | **Pass for core routes; activity degrades gracefully** | Shared cached `/api/chain`: 100 concurrent requests, p95 59 ms, 0 errors. `/api/universe`: 100 concurrent, p95 126 ms. Page: 50 concurrent, p95 128 ms. `/api/activity` initially failed (20 concurrent cold requests all returned 502). **Fixed:** shared in-flight computation, per-signature event cache and a 15s budget, so a slow RPC now returns a 202 "pending" response instead of an error. On the public devnet RPC, the first activity load for a market can take tens of seconds because of 429s. **Before inviting users, set `SOLANA_RPC_URL` to a private devnet RPC** (free tiers suffice). |
| Stale cached order book | **Fixed then pass** | Reproduced on devnet: an order was cancelled after being cached, and the fill was rejected on-chain (`AccountNotInitialized`) with nothing executed. The UI now maps stale-state failures to "the market changed… nothing was executed", refreshes immediately after any failed transaction, and shows the order-book data age, warning in amber when it is over 30s old (RPC delayed). The server serves the last good snapshot with its timestamp if the RPC fails. |
| Credentials | **Pass** | No keys or env files tracked or in git history. `KEEPER_KEYPAIR`, `SOLANA_RPC_URL` and key bytes are absent from `.next/static`. API responses contain no secrets. The operator/upgrade key path has been removed from the app. `.vercelignore` excludes `keys/`, keypairs and env files. |
| On-chain validation | **Pass** | Every movement of user funds is a program instruction signed by the user's wallet: deposit, withdraw, order, fill, exit, split, settle, refund. The program re-validates balances, ownership, price freshness, pause state, limits and developer restrictions. Server routes sign only keeper actions (price, market creation, test-USDC mint co-sign), none of which can move user funds. |

## Before inviting external users
1. Set `SOLANA_RPC_URL` (private devnet RPC) in Vercel.
2. Deploy per docs/DEPLOY_VERCEL.md and smoke-test `/`, `/trade/<mint>`, `/api/config`, `/api/chain`.
3. Tell testers: Phantom on **Devnet**, get SOL from faucet.solana.com, and test-USDC has no value.
4. Watch the keeper balance daily during the beta.

## Not verified
Real Phantom/Solflare extensions (testing used an injected Wallet Standard wallet through the same adapter path); multi-instance serverless behavior of the in-memory limiters (hard limits are on-chain and chain-checked); load against Vercel itself.

## Production deployment (2026-12-01)
Live at **https://counter-swart-five.vercel.app** (Vercel project `counter`, production branch `v2`, Root Directory `app`). Server env: `NEXT_PUBLIC_CLUSTER_URL`, `NEXT_PUBLIC_PROGRAM_ID`, `NEXT_PUBLIC_USDC_MINT`, and **Secrets** `KEEPER_KEYPAIR` and `SOLANA_RPC_URL` (Helius devnet). No upgrade-authority key is configured.

Smoke test:
- Pages `/`, both trade pages and `/portfolio` all return 200 (0.26–0.57s).
- `/api/chain` 0.2–0.5s. `/api/universe` 1,385 tokens. `/api/oracle` ok.
- `/api/activity` **0.3s cold** via Helius (tens of seconds on the public RPC).
- Keeper price push signed from production; a second push within 120s returns 429.
- 50 concurrent `/api/chain`: 0 errors, p95 1.03s.
- Browser bundle scan (19 JS files + 3 HTML pages): no Helius URL or api-key, no env var names, no keeper or operator key bytes.
- Git history: no RPC key.

Build fixes needed for Vercel: `../intel` type resolution (tsconfig `paths` limited to `@solana/web3.js`; a global `*` mapping had bypassed Next's bundled React and broke prerendering).
