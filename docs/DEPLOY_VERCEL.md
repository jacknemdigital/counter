# Deploying the Counter app to Vercel

The app lives in `app/` but imports `../intel` (and reads `intel/data/universe.json`), so the **project root must be the repo, with Root Directory = `app`**, and files outside the root directory included. `.vercelignore` excludes keys, keypairs, env files and build artifacts.

## One-time setup (CLI)
```bash
npx vercel login                     # interactive (run as: ! npx vercel login)
cd /path/to/counter                  # repo root, branch v2
npx vercel link                      # create project "counter"; when asked for the code directory, answer: app
```
In Project Settings, confirm: Framework **Next.js**, Root Directory **app**, "Include source files outside of the Root Directory" **enabled**, Node 22.

## Environment variables (Production)
| Name | Value | Type |
|---|---|---|
| `NEXT_PUBLIC_CLUSTER_URL` | `https://api.devnet.solana.com` | plain |
| `NEXT_PUBLIC_PROGRAM_ID` | `CShwrxef7YhBNt9fnxPFXSuqFwFcSawjgEoC3NA4GBLj` | plain |
| `NEXT_PUBLIC_USDC_MINT` | `GTarvd4g27QzYhnJjvagGTvrFHQuY5zQrkyUAKZxyPiv` | plain |
| `KEEPER_KEYPAIR` | JSON array from `keys/devnet/keeper.json` | **sensitive** |
| `SOLANA_RPC_URL` | private devnet RPC URL (recommended) | **sensitive** |
| `COINGECKO_PRO_API_KEY` | optional (Analyst plan) | sensitive |
| `MAX_AUTO_MARKETS`, `KEEPER_MIN_SOL`, `MIN_PRICE_INTERVAL_SECS` | optional (defaults 25 / 0.05 / 120) | plain |

**Never set** `OPERATOR_KEYPAIR` or any upgrade-authority key. The app no longer reads one.
```bash
npx vercel env add KEEPER_KEYPAIR production --sensitive < keys/devnet/keeper.json
npx vercel env add NEXT_PUBLIC_PROGRAM_ID production   # paste value
# repeat for the others
npx vercel deploy --prod
```

## Smoke test
`/`, `/trade/6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx`, `/api/config`, `/api/chain`, `/api/universe?view=gainers&interval=h1&pageSize=5`. Confirm `KEEPER_KEYPAIR` isn't in any client chunk (DevTools → Sources search).

Serverless note: the in-memory rate limits are per instance (best effort). The hard limits are on-chain: market cap, keeper balance floor, and the on-chain price-update interval.
