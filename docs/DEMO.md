# Counter: 3-minute demo script

Setup before recording: app running against devnet. Wallet A and Wallet B each funded with 100 test-USDC deposited. The demo developer wallet imported (see TESTING_UI.md). STONK price refreshed less than 15 min ago. Have the Explorer tabs from `deployments/devnet.json` open as backup.

| Time | Show | Say |
|---|---|---|
| 0:00–0:15 | Title card | "Thousands of Solana tokens can be bought but not shorted. No perp exchange will put up liquidity for a $5M memecoin. Counter doesn't need anyone to: every long is matched by a real short." |
| 0:15–0:50 | Paste the STONK mint → Assess | "Counter starts with CoinGecko's on-chain API: pools, liquidity, 24h volume, market cap and a week of hourly candles. From those it computes volatility and cross-pool price divergence, decides eligibility, and sets conservative leverage, size and open-interest caps plus a circuit breaker." Then paste a day-old pump token: "This one is rejected: pool too young, not enough history." |
| 0:50–1:10 | Identified developer wallets panel | "We look for wallets that control the token: mint and freeze authority, metadata update authority, the deployer of the creation transaction, and disclosed team wallets. Each comes with on-chain evidence and a confidence level, and they go into the market's restricted list on-chain." |
| 1:10–1:50 | Wallet A places Long 50 → switch to Wallet B → Fill | "Wallet A goes long with 50 test-USDC. Wallet B takes the other side. Both sides' collateral is now locked in this market's own vault. The protocol put up nothing: it holds exactly the traders' 100." Show the Explorer fill transaction. |
| 1:50–2:20 | Developer wallet: Long succeeds, Short fails, Fill-as-short fails | "This wallet is flagged as the token's developer. It can go long, and that's a public confidence signal. But the program rejects any order or fill that would make it short: DeveloperShortForbidden. That isn't the UI blocking it; the transaction itself fails." Show the failed transaction on Explorer. |
| 2:20–2:45 | Explorer: SIMULATED −60% price + settlement tx (from `deployments/devnet.json`) | "Payouts are bounded. If the token drops 60%, the long gets 40 and the short gets 160, out of the 200 they escrowed. A payout can never exceed the pair's collateral, so price gaps can't create bad debt. This settlement used a clearly labelled simulated price." |
| 2:45–3:00 | README trust section | "Counter is an experimental peer-to-peer derivative with perpetual-style exposure, not a full perp exchange. Prices come from a disclosed keeper relaying CoinGecko data, developer detection is address-based, and it runs on devnet only. The code, tests and every transaction are in the repo." |

Fallback if the wallet UI misbehaves: run `CLUSTER_URL=https://api.devnet.solana.com npm run demo -- full-demo markets/STONK.json`, which prints every step with an Explorer link.
