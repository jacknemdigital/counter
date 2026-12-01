# Demo script (~3 min)

1. **Problem (15s).** Small-cap Solana tokens can be bought but not shorted. Perp exchanges won't make markets in them.
2. **CoinGecko discovery (40s).** In the UI (or `npm run assess -- <mint>`), paste a mint such as STONK `6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx`. Show liquidity, volume, market cap, volatility, pool divergence, the eligibility verdict and the generated limits. Then paste a fresh pump token to show it is **rejected** (young pool or thin liquidity).
3. **Developer identification (20s).** Show the identified wallets with their evidence (metadata update authority, mint authority) and their confidence level.
4. **Create market (15s).** Click Create Market. The operator signs `initialize_market` and `set_restricted`, and the keeper pushes the live CoinGecko price.
5. **P2P match (40s).** Wallet A deposits 100 test-USDC and places a long. Wallet B deposits and fills it as the short. Both show 100 locked. The vault holds exactly 200, none of it from the protocol.
6. **Developer rule (25s).** The developer wallet's long order succeeds. Its short order fails with `DeveloperShortForbidden`, and so does trying to fill someone's long.
7. **Settlement (25s).** Push a **SIMULATED** −60% price (labeled), then settle. A has 40 and B has 160, and the vault equals the sum of balances. Withdraw.
8. **Honesty slide (10s).** Trusted oracle, address-based developer detection, devnet only.

Scripted alternative: `CLUSTER_URL=https://api.devnet.solana.com npm run demo -- full-demo markets/STONK.json` prints every step with an explorer link.
