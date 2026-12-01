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
export async function pushAggregatedPrice(mint: string) {
  const { program, admin, P } = serverCtx();
  const market = P.market(new PublicKey(mint), usdcMint());
  const agg = await aggregatePrice(mint);
  if (!agg.ok || !agg.priceUsd) throw new Error(`oracle refused: ${agg.reason ?? "no aggregate price"}`);
  const sig = await program.methods
    .updatePrice(toPrice(agg.priceUsd), Math.min(65535, agg.divergenceBps ?? 0), Math.min(255, agg.independentPools))
    .accountsPartial({ oracleAuthority: admin.publicKey, market }).rpc();
  const m = await program.account.market.fetch(market);
  return { sig, usd: agg.priceUsd, sources: agg.independentPools, divergenceBps: agg.divergenceBps, paused: m.paused };
}
