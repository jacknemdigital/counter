// Server-only helpers (operator keypair, program client). Never import from client components.
import * as anchor from "@anchor-lang/core";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import idl from "../idl/longtail.json";
import type { Longtail } from "../idl/longtail";
import { CLUSTER_URL, USDC_MINT_STR, pdas, toPrice } from "./client";
import { getToken, getPools, CG_SOURCE } from "../../../intel/src/coingecko";

const loadKey = (name: string): Keypair => {
  const raw = process.env[name];
  if (!raw) throw new Error(`${name} not configured on server`);
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(raw)));
};
/** Keeper: oracle authority + test-USDC mint authority. The only key a public deployment should hold. */
export const keeper = () => loadKey("KEEPER_KEYPAIR");
/** Program upgrade authority: needed only to create markets. Local operator use only, never on a public host. */
export function operator(): Keypair {
  if (process.env.ENABLE_CREATE_MARKET !== "true") throw new Error("market creation is disabled on this deployment (operator-only)");
  return loadKey("OPERATOR_KEYPAIR");
}
export const usdcMint = () => {
  if (!USDC_MINT_STR) throw new Error("NEXT_PUBLIC_USDC_MINT not configured");
  return new PublicKey(USDC_MINT_STR);
};
export function serverCtx(signer: Keypair = keeper()) {
  const conn = new Connection(CLUSTER_URL, "confirmed");
  const admin = signer;
  const provider = new anchor.AnchorProvider(conn, new anchor.Wallet(admin), { commitment: "confirmed" });
  const program = new anchor.Program<Longtail>(idl as any, provider);
  return { conn, admin, program, P: pdas(program.programId) };
}

/** Live CoinGecko price with cross-pool divergence check (same as scripts/demo.ts pushPrice), then update_price. */
export async function pushLivePrice(mint: string) {
  const { program, admin, P } = serverCtx();
  const market = P.market(new PublicKey(mint), usdcMint());
  const t = await getToken(mint);
  const pools = (await getPools(mint)).sort((x, y) => y.reserveUsd - x.reserveUsd);
  if (!t?.priceUsd || !pools[0]?.tokenPriceUsd) throw new Error("no live price; refusing to update");
  const div = Math.abs(t.priceUsd - pools[0].tokenPriceUsd) / Math.min(t.priceUsd, pools[0].tokenPriceUsd);
  if (div > 0.05) throw new Error(`token vs deepest-pool price divergence ${(div * 100).toFixed(1)}%; refusing to update`);
  const sig = await program.methods.updatePrice(toPrice(t.priceUsd)).accountsPartial({ oracleAuthority: admin.publicKey, market }).rpc();
  const m = await program.account.market.fetch(market);
  return { sig, usd: t.priceUsd, source: `LIVE ${CG_SOURCE}`, paused: m.paused };
}
