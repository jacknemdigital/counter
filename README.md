# Longtail — peer-to-peer long/short markets for long-tail Solana tokens

> Hackathon MVP for the CoinGecko × Superteam **Long Tail** hackathon. **Devnet only. Experimental. Not audited. Collateral is devnet test-USDC.**

Traders can't short most small-cap Solana tokens because no perp exchange will provide liquidity for them. Longtail doesn't provide liquidity either: **every long is matched by a real short** and both escrow equal collateral in an isolated on-chain market. The protocol facilitates matching, escrow and settlement, and contributes zero capital.

- **CoinGecko-powered market creation.** Paste a mint. Longtail pulls pools, liquidity, volume, market cap and hourly OHLCV from the CoinGecko on-chain API, then decides whether the token is eligible and sets conservative leverage, size and open-interest limits plus a circuit breaker.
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

## Devnet
See [docs/STATUS.md](docs/STATUS.md) for the program ID, market addresses and transaction signatures (`deployments/devnet.json`).

## Trust assumptions & limitations
- **Prices come from a trusted, disclosed updater** that relays CoinGecko data. It checks divergence and has a circuit breaker, but it is not manipulation-proof or trustless.
- Developer identification is address-based. **Anonymous wallets can bypass it.** We do not claim that every developer is prevented from shorting.
- Either counterparty can close the pair at any time, which closes the other side too.
- The operator key (upgrade, market and oracle authority) is a single devnet key. The market authority cannot move user funds. If the oracle goes silent, or a pause lasts longer than the refund window (at most 30 days), anyone can unwind positions at entry.
- See [docs/THREAT_MODEL.md](docs/THREAT_MODEL.md).

## Attribution
Built with Anchor (Apache-2.0), SPL Token, @solana/web3.js, Solana wallet-adapter, Next.js, and the CoinGecko / GeckoTerminal on-chain API. We reviewed ProtoPerps, Percolator and solana-labs/perpetuals but **did not reuse their code**: ProtoPerps has no license, and the others use LP/insurance-pool designs. All program, intel and UI code in this repo is original to this project. License: Apache-2.0.
