# Counter: hackathon submission

**One-liner:** Counter lets anyone go long or short the long tail of Solana against another trader. Every position is fully collateralized peer to peer, exits don't disturb your counterparty, markets are discovered and risk-screened with CoinGecko data, and the program stops a token's identified developers from shorting it.

## The problem
Thousands of Solana tokens worth $100k–$250M trade on DEXs and launchpads, but you can only buy them. Perp venues list a few hundred liquid assets because they, or their LP pools, must take the other side. Bearish traders have no tool, and developers can quietly bet against their own holders elsewhere.

## What Counter is
An **experimental peer-to-peer derivative with perpetual-style exposure and bounded payouts**, live as a public beta on Solana devnet. It has no expiry, no funding rate and no protocol liquidity. It is not a conventional perpetual futures exchange.

- **Peer-to-peer collateral.** A long exists only when a short takes the other side. Both escrow equal test-USDC in an isolated per-market vault. The protocol never takes a position, runs a pool or makes markets.
- **Bounded, always-solvent payouts.** `long = C ± min(C, C·L·ΔP/P0)` and `short = 2C − long`, in integer math on-chain. No position can owe more than its pair escrowed, so there is no bad debt and no socialized loss.
- **Independent exits.** Sell your side at the on-chain reference price to another trader, who inherits its exact terms, while your counterparty's entitlement stays exactly unchanged. Split a position for partial exits. Proven in an executable accounting model (20,512 checks) and on-chain tests.
- **Long-tail discovery from CoinGecko.** 1,385 real Solana tokens screened with transparent factors (liquidity, concentration, activity, pool age, circulating market cap, independent price sources, divergence, token authorities and program), plus Market Movers (gainers/losers by interval, volume spikes, new eligible) and **Opportunities**: deployed markets ranked by real unmatched on-chain orders, so opposing traders find each other.
- **Market creation in one flow.** Search a token, see why it qualifies or fails, create the market (server re-assessment plus a delegated, capped, rate-limited creator key that can't alter markets afterwards), then place the first order.
- **On-chain developer restrictions and commitments.** Identified developer wallets can't short, take a short or buy a short side; the program enforces this on every path. They can go long and voluntarily commit their long until a date, visible on-chain. Commitments survive splits and transfers.
- **Transparent oracle.** A liquidity-weighted median across independent DEX pools is posted by a disclosed keeper, with source count and divergence recorded per update, a stale-price guard and a circuit breaker with recorded reasons.

## V3 at a glance
- **Unified spot + derivatives terminal.** Read-only Jupiter quotes (execution disabled) next to Counter's peer-to-peer derivatives, with shared charts and market data. Network and execution status are labelled per mode.
- **10 live derivative markets** on recognizable Solana tokens (BONK, WIF, POPCAT, FARTCOIN, USELESS, MOODENG, GIGA, GOAT, STONK, CLAUDIA), each admitted by the unchanged risk screen. Six popular tokens were **rejected** for unreliable pricing or volume; spot quotes remain available for them.
- **Liquidity opportunities.** Real unmatched long/short collateral across markets, one click from the opposite trade.
- **GMGN-style public ledger.** Every trader's position: opened at, closed at, PnL, plus Top Traders, all from on-chain events.
- **Honest order semantics.** On-chain enforced limit prices; price alerts with one-click exit instead of pretend stop orders.

## Proven on devnet
V2 program `CShwrxef7YhBNt9fnxPFXSuqFwFcSawjgEoC3NA4GBLj` (V1 `39u7…` kept as a fallback). In `deployments/devnet-v2.json`:
- A **browser-signed lifecycle** through the app: deposit, post long, take as short, list the long, buy it at mark, settle.
- **Fresh-wallet onboarding:** faucet, then first deposit.
- **Keeper market creation** through the public route.
- A transfer that left the counterparty unaffected, a split with partial exit, and on-chain rejections of developer shorts, developer short purchases and early exit from a committed long.

Tests: 15 integration/adversarial, 3 payout-math/stress (−90%, +100%, +500%), 19 intel, and 20,512 accounting-model checks.

## Honest limits
- The oracle is a trusted keeper relaying CoinGecko on-chain pool data. It is aggregated and divergence-checked, but not decentralized and not manipulation-proof.
- Developer detection is address-based, and anonymous wallets can bypass it. A commitment is not a rug-pull guarantee.
- Exits need a buyer, and sides below 25% equity can't be transferred. It runs on devnet test-USDC only and has not been audited.

## Links
- Repo: https://github.com/jacknemdigital/counter (V2 on branch `v2`; V1 on tag `v1.0`)
- Live app: https://counter-swart-five.vercel.app (Solana devnet; Phantom on Devnet; test-USDC has no value)
- Demo video: `<URL>`
- Evidence: `deployments/devnet-v2.json`
