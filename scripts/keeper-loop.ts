/**
 * Keeper loop (devnet demo helper): pushes aggregated CoinGecko-derived prices for every V2 market
 * every N minutes so oracles never go stale (maxStalenessSecs is 900s) during a demo.
 *
 * Usage (repo root):
 *   CLUSTER_URL=<devnet rpc> npx ts-node -T scripts/keeper-loop.ts
 * Env: CLUSTER_URL (default public devnet RPC), KEEPER_KEYPAIR (JSON array or file path; default keys/devnet/keeper.json),
 *      KEEPER_INTERVAL_MIN (default 4), KEEPER_MIN_AGE_SECS (skip markets updated more recently; default 120, matches the web throttle).
 * Same logic as scripts/demo.ts pushPrice: aggregatePrice (multi-pool median, refuses on divergence) then update_price.
 * Devnet only. Set ALLOW_CUSTOM_RPC=1 to use a private devnet RPC URL that lacks "devnet" in its hostname.
 */
import * as anchor from "@anchor-lang/core";
import { Connection, Keypair } from "@solana/web3.js";
import * as fs from "fs";
import * as path from "path";
import idl from "../app/src/idl/longtail.json";
import { toPrice } from "./client";
import { aggregatePrice } from "../intel/src/oracle";

const URL = process.env.CLUSTER_URL || "https://api.devnet.solana.com";
if (!/devnet|localhost|127\.0\.0\.1/.test(URL) && !process.env.ALLOW_CUSTOM_RPC) throw new Error("Refusing non-devnet RPC (set ALLOW_CUSTOM_RPC=1 for a private devnet endpoint).");
const EVERY = Number(process.env.KEEPER_INTERVAL_MIN ?? "4") * 60_000;
const MIN_AGE = Number(process.env.KEEPER_MIN_AGE_SECS ?? "120");
const raw = process.env.KEEPER_KEYPAIR || path.join(process.cwd(), "keys", "devnet", "keeper.json");
const keeper = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw.trim().startsWith("[") ? raw : fs.readFileSync(raw, "utf8"))));
const conn = new Connection(URL, "confirmed");
const program = new anchor.Program(idl as any, new anchor.AnchorProvider(conn, new anchor.Wallet(keeper), { commitment: "confirmed" })) as any;

async function round() {
  const ms = await program.account.market.all();
  console.log(`[${new Date().toISOString()}] ${ms.length} market(s)`);
  for (const m of ms) {
    const mint = m.account.tokenMint.toBase58();
    const age = Math.floor(Date.now() / 1000) - m.account.lastPriceTs.toNumber();
    if (m.account.price.toNumber() > 0 && age < MIN_AGE) { console.log(`  ${mint.slice(0, 6)} fresh (${age}s)`); continue; }
    try {
      const agg = await aggregatePrice(mint);
      if (!agg.ok || !agg.priceUsd) { console.log(`  ${mint.slice(0, 6)} refused: ${agg.reason ?? "no price"}`); continue; }
      const sig = await program.methods.updatePrice(toPrice(agg.priceUsd), Math.min(65535, agg.divergenceBps ?? 0), Math.min(255, agg.independentPools))
        .accountsPartial({ oracleAuthority: keeper.publicKey, market: m.publicKey }).signers([keeper]).rpc();
      console.log(`  ${mint.slice(0, 6)} $${agg.priceUsd} ${sig.slice(0, 12)}...`);
    } catch (e: any) { console.log(`  ${mint.slice(0, 6)} error: ${e?.error?.errorCode?.code ?? e.message}`); }
  }
}
(async () => { for (;;) { try { await round(); } catch (e: any) { console.log("round failed:", e.message); } await new Promise((r) => setTimeout(r, EVERY)); } })();
