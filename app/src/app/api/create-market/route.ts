import { NextResponse } from "next/server";
import * as anchor from "@anchor-lang/core";
import { PublicKey } from "@solana/web3.js";
import { assessMint } from "../../../../../intel/src/assess";
import { serverCtx, usdcMint, pushAggregatedPrice, rateLimit, clientIp, KEEPER_MIN_SOL } from "../../../lib/server";
import { LAMPORTS_PER_SOL } from "@solana/web3.js";
import { USDC } from "../../../lib/client";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
/** V2 delegated creation: the keeper (config.market_creator) creates the market after the server re-runs the full assessment. */
export async function POST(req: Request) {
  try {
    if (process.env.DISABLE_CREATE_MARKET === "true") return NextResponse.json({ error: "market creation is disabled on this deployment" }, { status: 403 });
    const { mint } = await req.json();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(mint))) return NextResponse.json({ error: "invalid mint" }, { status: 400 });
    // abuse controls: per-IP (best effort) and a global spacing between creations; hard cap + keeper floor below
    if (!rateLimit("create:" + clientIp(req), 3, 3_600_000)) return NextResponse.json({ error: "market creation limit: 3 per hour per client" }, { status: 429 });
    if (!rateLimit("create:global", 1, 20_000)) return NextResponse.json({ error: "another market was just created; try again in 20 seconds" }, { status: 429 });
    const cfg = await assessMint(mint, { maxSigPages: 1 });
    const a = cfg.assessment;
    if (!a.eligible || !a.limits) return NextResponse.json({ error: `token not eligible: ${a.reasons.join("; ")}` }, { status: 400 });
    const { conn, admin, program, P } = serverCtx();
    const usdc = usdcMint();
    const market = P.market(new PublicKey(mint), usdc);
    if (await conn.getAccountInfo(market)) return NextResponse.json({ error: "market already exists" }, { status: 400 });
    if ((await conn.getBalance(admin.publicKey)) < KEEPER_MIN_SOL * LAMPORTS_PER_SOL) return NextResponse.json({ error: "market creation paused: keeper balance is reserved for oracle updates" }, { status: 503 });
    const max = Math.max(1, parseInt(process.env.MAX_AUTO_MARKETS ?? "25") || 25);
    const count = (await program.account.market.all([{ memcmp: { offset: 72, bytes: usdc.toBase58() } }])).length;
    if (count >= max) return NextResponse.json({ error: `market cap reached (${count}/${max} deployed markets)` }, { status: 400 });
    const L = a.limits; const BN = anchor.BN;
    const sigs: Record<string, string> = {};
    sigs.initializeMarket = await program.methods.initializeMarket({
      tokenMint: new PublicKey(mint), oracleAuthority: admin.publicKey, leverageBps: L.leverageBps,
      minCollateral: new BN(L.minCollateralUsdc * USDC), maxOrderCollateral: new BN(L.maxOrderCollateralUsdc * USDC),
      maxOpenInterest: new BN(L.maxOpenInterestUsdc * USDC), maxStalenessSecs: new BN(L.maxStalenessSecs),
      maxPriceMoveBps: L.maxPriceMoveBps, refundAfterSecs: new BN(L.refundAfterSecs),
    }, cfg.restricted.slice(0, 8).map((s) => new PublicKey(s)))
      .accountsPartial({ authority: admin.publicKey, market, collateralMint: usdc, vault: P.vault(market), config: P.config() }).rpc();
    try { sigs.updatePrice = (await pushAggregatedPrice(mint)).sig; } catch (e: any) { sigs.updatePriceError = e.message; }
    return NextResponse.json({ market: market.toBase58(), signatures: sigs });
  } catch (e: any) { return NextResponse.json({ error: e?.error?.errorCode?.code ?? e.message }, { status: 500 }); }
}
