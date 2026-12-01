# Counter — peer-to-peer long/short markets for long-tail Solana tokens

> Hackathon MVP for the CoinGecko × Superteam **Long Tail** hackathon. **Devnet only. Experimental. Not audited. Collateral is devnet test-USDC.**

Traders can't short most small-cap Solana tokens because no perp exchange will provide liquidity for them. Counter doesn't provide liquidity either: **every long is matched by a real short** and both escrow equal collateral in an isolated on-chain market. The protocol facilitates matching, escrow and settlement, and contributes zero capital.

- **CoinGecko-powered market creation.** Paste a mint. Counter pulls pools, liquidity, volume, market cap and hourly OHLCV from the CoinGecko on-chain API, then decides whether the token is eligible and sets conservative leverage, size and open-interest limits plus a circuit breaker.
- **Peer-to-peer, fully collateralized.** Payout `long = C ± min(C, C·L·ΔP/P0)`, `short = 2C − long`. Payouts can never exceed escrow, so price gaps can't create bad debt.
- **Developers can't short their own token.** Identified dev wallets (mint/freeze authority, metadata update authority, creation-tx deployer, disclosed team wallets) are stored per market. The **program** rejects any order or fill that would make them short. They can still go long and close longs.

It is an *experimental P2P derivative with perpetual-style exposure*. It has no funding rate and no expiry, and either counterparty can close the pair at the oracle price. It is **not** a full perpetual futures exchange. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Example (1x)
A goes long and B goes short, 100 test-USDC each, so 200 is escrowed. If the price falls 60%, A gets 40 and B gets 160. If it rises 60%, A gets 160 and B gets 40. The vault's balance is always the sum of user balances; tests assert this after every step.

## Repo
| Path | What |
|---|---|
| `programs/longtail` | Anchor program (Rust) |
| `tests/longtail.ts` | 10 localnet integration/adversarial tests + Rust unit tests for payout math |
| `intel/` | CoinGecko client, eligibility engine (+6 fixture tests), developer identification |
| `scripts/demo.ts` | operator / keeper / scripted demo CLI |
| `app/` | minimal Next.js UI |
| `docs/` | architecture, interfaces, threat model, status, demo script |

## Run locally
```bash
# prerequisites: Rust, Solana CLI (Agave 4.x), Anchor 1.2.2 (avm), Node 22
npm install
npm test                                  # anchor test --validator legacy (10 tests)
npm run test:intel                        # eligibility fixtures
cargo test -p longtail --lib              # payout math

npm run assess -- discover 10             # find long-tail candidates via CoinGecko
npm run assess -- <MINT> --write          # assess + write markets/<SYMBOL>.json

solana-test-validator --reset --upgradeable-program $(solana-keygen pubkey target/deploy/longtail-keypair.json) target/deploy/longtail.so ~/.config/solana/id.json
npm run demo -- full-demo markets/STONK.json   # full lifecycle with 3 test wallets
```
Optional: `COINGECKO_PRO_API_KEY` or `COINGECKO_DEMO_API_KEY`. Without a key, the public GeckoTerminal endpoint is used.

## Devnet deployment (live)
| Item | Address / tx |
|---|---|
| Program | [`39u7rnDLLzYiB18zLGWYC5vrSq1My6aDNDwZEecyriEf`](https://explorer.solana.com/address/39u7rnDLLzYiB18zLGWYC5vrSq1My6aDNDwZEecyriEf?cluster=devnet) ([deploy tx](https://explorer.solana.com/tx/2FT2ECodd8VVo2rwJsWDWBS5YXqeANbwm2wo9QekXcXAn4cahJ443B2xHNDoQbT3KnU8xKztnA64i2wdSrDGnees?cluster=devnet)) |
| test-USDC mint (NOT real USDC) | [`GTarvd4g27QzYhnJjvagGTvrFHQuY5zQrkyUAKZxyPiv`](https://explorer.solana.com/address/GTarvd4g27QzYhnJjvagGTvrFHQuY5zQrkyUAKZxyPiv?cluster=devnet) |
| STONK market | [`GUwYvMTpYE9C2fzXobNGXTz4j5qwUNGUTYT98RQdcjdn`](https://explorer.solana.com/address/GUwYvMTpYE9C2fzXobNGXTz4j5qwUNGUTYT98RQdcjdn?cluster=devnet) |
| CLAUDIA market | [`2NHYdDSK2hkSE85ik9PKUMu55mar4zVtLCNpYDvFyGLd`](https://explorer.solana.com/address/2NHYdDSK2hkSE85ik9PKUMu55mar4zVtLCNpYDvFyGLd?cluster=devnet) |
| A long ⇄ B short matched | [fill tx](https://explorer.solana.com/tx/41qxyYT8nFjARzQXrBQ4Cism5ABmiERLwCi2ZHdJ2YFVm7AvcqpssddUVqU6sAUyRuNp39EdRGXjf7nm6GbbmkoE?cluster=devnet) |
| Developer long allowed | [tx](https://explorer.solana.com/tx/63cVcw7t1TWdrUHfoThuRfYHfCbutqYPXkeb42eN534dkyztb7C8hd7M8NEARQPmAu4oK3t4XCtMheAfjTdGQ4Tx?cluster=devnet) |
| Developer short order **rejected on-chain** | [failed tx](https://explorer.solana.com/tx/2yR7R2ps94tJ4iHYztTL8ZkrDG8b9W1Vh5uWDyr37svUtdfdAwreJAuwWDvMXTdbjXpyL3phgtSkPVFuvMFzvCVL?cluster=devnet) |
| Developer taking short side **rejected on-chain** | [failed tx](https://explorer.solana.com/tx/5H7kxnRDJnX1FYmdfW6Zp2seb7PHErwV2ZpGYMCgrRxwhWjQBEJuqYQuUU7t29ZcC5kaT1B8tLZxKECHd1c8VUt2?cluster=devnet) |
| SIMULATED −60% price | [tx](https://explorer.solana.com/tx/2neiQRR6icHLAtP97DoWyo15yHdCLgMrpTpctZZktk9k8ftVdco9evEEQTpfsoQXASwejbdacNoq5Kpeja85N7mK?cluster=devnet) |
| Settlement (A 40 / B 160) | [tx](https://explorer.solana.com/tx/3rqX9ev3BPWT3vjNUVQueh11BJfbhQrhqjv5z8PA3715HxPebssBXpKkxRnK7NQ47FXhv3LfKfFpDuCPX3YYWGt3?cluster=devnet) |
| Developer closes long | [tx](https://explorer.solana.com/tx/bDHTKPTkmd5cFvigugUyKQ8PsrbSCm6pqRDtZiFMw1j7Q4Fi43eEtFrasJiXtf6TZyYHh7ABTHZvGJqJfwCY3eS?cluster=devnet) |

Every signature from the run is in [`deployments/devnet.json`](deployments/devnet.json). Final state: vault 600 test-USDC = sum of user balances (A 140, B 290, DEV 170); the protocol contributed 0. The "developer" in the devnet demo is a test wallet added to the restricted list, because real developer wallets can't sign on devnet. STONK's restricted list also includes its real identified metadata update authority.

## Trust assumptions & limitations
- **Prices come from a trusted, disclosed updater** that relays CoinGecko data. It checks divergence and has a circuit breaker, but it is not manipulation-proof or trustless.
- Developer identification is address-based. **Anonymous wallets can bypass it.** We do not claim that every developer is prevented from shorting.
- Either counterparty can close the pair at any time, which closes the other side too.
- The operator key (upgrade, market and oracle authority) is a single devnet key. The market authority cannot move user funds. If the oracle goes silent, or a pause lasts longer than the refund window (at most 30 days), anyone can unwind positions at entry.
- See [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Attribution
Built with Anchor (Apache-2.0), SPL Token, @solana/web3.js, Solana wallet-adapter, Next.js, and the CoinGecko / GeckoTerminal on-chain API. We reviewed ProtoPerps, Percolator and solana-labs/perpetuals but **did not reuse their code**: ProtoPerps has no license, and the others use LP/insurance-pool designs. All program, intel and UI code in this repo is original to this project. License: Apache-2.0.
