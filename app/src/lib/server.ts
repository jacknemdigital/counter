// Server-only helpers (keeper keypair, program client). Never import from client components.
import * as anchor from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import idl from "../idl/longtail.json";
import type { Longtail } from "../idl/longtail";
import { CLUSTER_URL, USDC_MINT_STR, pdas, toPrice } from "./client";
import { aggregatePrice } from "../../../intel/src/oracle";

const loadKey = (name: string): Keypair => {
  const raw = process.env[name];
  if (!raw) throw new Error(`${name} not configured on server`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
};
/** Keeper: oracle authority + test-USDC mint authority. The only key a public deployment should hold. */
export const keeper = () => loadKey("KEEPER_KEYPAIR");
/** Server-only RPC (never NEXT_PUBLIC). A free Helius/QuickNode devnet URL avoids public-RPC rate limits. */
export const SERVER_RPC = process.env.SOLANA_RPC_URL || CLUSTER_URL;
export const usdcMint = () => {
  if (!USDC_MINT_STR) throw new Error("NEXT_PUBLIC_USDC_MINT not configured");
  return new PublicKey(USDC_MINT_STR);
};
export function serverCtx(signer: Keypair = keeper()) {
  const conn = new Connection(SERVER_RPC, "confirmed");
  const admin = signer;
  const provider = new anchor.AnchorProvider(conn, new anchor.Wallet(admin), { commitment: "confirmed" });
  const program = new anchor.Program<Longtail>(idl as any, provider);
  return { conn, admin, program, P: pdas(program.programId) };
}

/** Multi-pool aggregated price (intel/src/oracle.ts), then update_price signed by the keeper. Refuses if the aggregate is not ok. */
/** Best-effort in-memory limiter (per serverless instance). Hard limits live on-chain / in the
 *  checks below (market cap, keeper balance floor, on-chain last_price_ts interval). */
const hits = new Map<string, number[]>();
export function rateLimit(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const arr = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
  if (arr.length >= max) { hits.set(key, arr); return false; }
  arr.push(now); hits.set(key, arr); return true;
}
export const clientIp = (req: Request) => (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
/** Keep enough keeper SOL for oracle updates; non-essential keeper spending stops below this. */
export const KEEPER_MIN_SOL = Number(process.env.KEEPER_MIN_SOL ?? "0.05");
export class LimitError extends Error {}

const MIN_PRICE_INTERVAL_SECS = Number(process.env.MIN_PRICE_INTERVAL_SECS ?? "120");
const inflight = new Map<string, Promise<any>>();
/** Push a keeper price. Throttled per market using the ON-CHAIN last update time (shared by all
 *  instances), and deduplicated for concurrent requests. */
export function pushAggregatedPrice(mint: string) {
  const k = mint;
  if (!inflight.has(k)) inflight.set(k, doPush(mint).finally(() => inflight.delete(k)));
  return inflight.get(k)!;
}
async function doPush(mint: string) {
  const { program, admin, P } = serverCtx();
  const market = P.market(new PublicKey(mint), usdcMint());
  const cur = await program.account.market.fetchNullable(market);
  const age = cur ? Math.floor(Date.now() / 1000) - cur.lastPriceTs.toNumber() : Infinity;
  if (cur && cur.price.toNumber() > 0 && age < MIN_PRICE_INTERVAL_SECS) throw new LimitError(`price was updated ${age}s ago; refresh allowed every ${MIN_PRICE_INTERVAL_SECS}s`);
  const agg = await aggregatePrice(mint);
  if (!agg.ok || !agg.priceUsd) throw new Error(`oracle refused: ${agg.reason ?? "no aggregate price"}`);
  const sig = await program.methods
    .updatePrice(toPrice(agg.priceUsd), Math.min(65535, agg.divergenceBps ?? 0), Math.min(255, agg.independentPools))
    .accountsPartial({ oracleAuthority: admin.publicKey, market }).rpc();
  const m = await program.account.market.fetch(market);
  return { sig, usd: agg.priceUsd, sources: agg.independentPools, divergenceBps: agg.divergenceBps, paused: m.paused };
}
