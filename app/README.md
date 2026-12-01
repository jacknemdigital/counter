# Longtail app (devnet, test-USDC)

Minimal Next.js UI for the Longtail program: experimental, fully collateralized peer-to-peer long/short markets on long-tail Solana tokens. Devnet only; collateral is test-USDC (no real value).

## Run
    cp .env.example .env.local   # fill in values
    npm install
    npm run dev                  # or: npm run build && npm start

## Env
- `NEXT_PUBLIC_CLUSTER_URL` (default devnet), `NEXT_PUBLIC_PROGRAM_ID`, `NEXT_PUBLIC_USDC_MINT` (test-USDC mint)
- Server-only: `OPERATOR_KEYPAIR` (JSON secret-key array), optional `COINGECKO_PRO_API_KEY` / `COINGECKO_DEMO_API_KEY`

## Trust / simulated
- The operator key lives only on the server (API routes). It is trusted to create markets, set the developer-restricted list, push prices (live CoinGecko price with a 5% cross-pool divergence check) and mint test-USDC from the faucet. It cannot move user funds.
- Developer identification is heuristic (CoinGecko/on-chain data); data source: CoinGecko on-chain API / GeckoTerminal.
- The server imports `../intel/src` from the parent repo (`experimental.externalDir`). A webpack alias stubs `@solana-mobile/wallet-adapter-mobile` (dependency conflicts); desktop wallets via wallet-standard only.
- `package.json` pins `@solana/errors`/`codecs-core` and `@types/react` to work around hoisting conflicts.
