# Longtail — project instructions

CoinGecko × Superteam Long Tail hackathon MVP: experimental, fully collateralized **peer-to-peer** long/short markets on long-tail Solana tokens. Devnet only. Never deploy to mainnet or use real funds.

## Non-negotiables
- Liquidity only from opposing traders; protocol never supplies counterparty capital or a pool.
- Every payout is funded by the matched pair's escrowed collateral (bounded payout, exact conservation).
- Identified developer wallets can never take short exposure (enforced in the program, not UI).
- Integer fixed-point math only for settlement. Collateral 6 dp; price = USD × 1e12.
- Do not claim it is a full perpetual exchange, manipulation-proof, or that all devs are blocked.
- Label simulated prices and test-USDC clearly.

## Resource rules
Targeted reads/greps, no repo-wide rereads. Cheap models for routine work. Two failed attempts → simplify. Update `docs/STATUS.md` instead of writing new reports.

## Layout
- `programs/longtail` Anchor program (single file `lib.rs`)
- `tests/longtail.ts` integration/adversarial tests (`npm test` = `anchor test --validator legacy`)
- `intel/` CoinGecko on-chain API client, eligibility engine, developer identification (`npm run assess`, `npm run test:intel`)
- `scripts/demo.ts` operator/keeper/demo CLI; `scripts/client.ts` PDA + price helpers
- `app/` minimal Next.js UI
- `markets/*.json` generated market configs; `deployments/*.json` tx evidence

## Toolchain
`export PATH="$HOME/.local/share/solana/install/active_release/bin:$HOME/.avm/bin:$PATH"` — Solana CLI 4.x, Anchor 1.2.2 (`@anchor-lang/core`). `anchor test` needs `--validator legacy` (surfpool not installed).

Docs: `docs/ARCHITECTURE.md`, `docs/INTERFACES.md`, `docs/STATUS.md`, `docs/THREAT_MODEL.md`.
