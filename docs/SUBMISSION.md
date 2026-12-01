# Counter: hackathon submission

**One-liner:** Counter lets anyone go long or short long-tail Solana tokens against another trader. Every position is fully collateralized peer to peer, markets are created from CoinGecko data, and the program stops a token's identified developers from shorting it.

## The problem
The long tail of Solana (thousands of tokens worth $100k–$250M) trades on DEXs and launchpads, but you can only buy it. Perpetual exchanges list a few hundred liquid assets because they, or their LP pools, have to take the other side. A bearish trader has no tool, and a token's own developers can quietly bet against their holders elsewhere.

## What Counter does
Counter is an **experimental peer-to-peer derivative with perpetual-style exposure and bounded payouts**, running on Solana devnet.

- **Peer-to-peer collateral, zero protocol liquidity.** A long only exists when a short takes the other side. Both escrow the same test-USDC collateral in an isolated, per-market vault. The protocol never takes a position, runs a pool or puts up capital.
- **Bounded, always-solvent payouts.** `long = C ± min(C, C·L·ΔP/P0)` and `short = 2C − long`, computed with integer math on-chain. A position can never owe more than its pair escrowed, so price gaps create no bad debt and no socialized losses. Leverage is capped at 3x on-chain; generated markets use 1–2x.
- **Long-tail markets from CoinGecko.** Paste any Solana mint. Counter calls the CoinGecko on-chain API (token, pools, hourly OHLCV) to measure liquidity, volume, market cap, pool age, realized volatility and cross-pool divergence. It then decides eligibility and sets per-market limits: max order, open-interest cap, leverage and a price circuit breaker. The keeper relays CoinGecko prices on-chain and refuses updates when sources disagree.
- **On-chain developer restriction.** Counter identifies wallets that demonstrably control a token (mint and freeze authority, metadata update authority, creation-tx deployer, disclosed team wallets) and stores them in the market. The Solana program rejects any order or fill that would leave one of them short. They can still go long, which is a visible confidence signal, and close their longs.

## Proven on devnet
Program `39u7rnDLLzYiB18zLGWYC5vrSq1My6aDNDwZEecyriEf`, with live STONK and CLAUDIA markets. The full lifecycle is on Explorer:
- deposits and an A-long / B-short match
- the developer's long succeeding, while a developer short order and a developer short-side fill both **fail on-chain** with `DeveloperShortForbidden`
- settlement at a labelled simulated −60% move: long gets 40, short gets 160
- the vault exactly equal to the sum of user balances

Testing:
- 10 adversarial integration tests: double fills, insufficient opposing collateral, locked withdrawals, stale or paused prices, cross-market drains, market squatting, refund escape hatches
- payout-math unit tests
- eligibility fixture tests

## How it's built
- Anchor program (Rust) with isolated market PDAs, free/locked collateral accounting, on-chain resting orders with partial fills, permissionless settlement of wiped-out positions, a stale-price guard, a circuit breaker, and a refund path that stops the operator from freezing funds.
- TypeScript CoinGecko intel module (eligibility engine and developer identification).
- Next.js app with wallet adapter. Privileged keys stay server-side, and the public app holds only a limited keeper key.

## Honest limits
- **Not a full perpetual exchange.** There's no funding rate or mark/index price, and either counterparty can close the pair at the oracle price.
- **Trusted oracle.** Prices come from a disclosed keeper relaying CoinGecko data. It has divergence checks and a circuit breaker, but it isn't trustless or manipulation-proof.
- **Developer detection is address-based.** Anonymous wallets can get around it. We block identified wallets, not every developer.
- Devnet test-USDC only. Not audited.

## Links
- Repo: https://github.com/jacknemdigital/counter
- Demo video: `<URL>`
- Live app: `<URL>`
- Evidence: `deployments/devnet.json`
