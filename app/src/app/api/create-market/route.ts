import { NextResponse } from "next/server";
import * as anchor from "@anchor-lang/core";
import { PublicKey } from "@solana/web3.js";
import { assessMint } from "../../../../../intel/src/assess";
import { serverCtx, usdcMint, pushLivePrice, operator, keeper } from "../../../lib/server";
import { USDC, programData } from "../../../lib/client";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  try {
    const { mint } = await req.json();
    const op = operator(); // throws unless ENABLE_CREATE_MARKET=true
    const cfg = await assessMint(mint);
    const a = cfg.assessment;
    if (!a.eligible || !a.limits) return NextResponse.json({ error: `token not eligible: ${a.reasons.join("; ")}` }, { status: 400 });
    const { conn, admin, program, P } = serverCtx(op);
    const usdc = usdcMint();
    const market = P.market(new PublicKey(mint), usdc);
    const L = a.limits;
    const BN = anchor.BN;
    const sigs: Record<string, string> = {};
    if (await conn.getAccountInfo(market)) return NextResponse.json({ error: "market already exists" }, { status: 400 });
    sigs.initializeMarket = await program.methods.initializeMarket({
      tokenMint: new PublicKey(mint), oracleAuthority: keeper().publicKey, leverageBps: L.leverageBps,
      minCollateral: new BN(L.minCollateralUsdc * USDC), maxOrderCollateral: new BN(L.maxOrderCollateralUsdc * USDC),
      maxOpenInterest: new BN(L.maxOpenInterestUsdc * USDC), maxStalenessSecs: new BN(L.maxStalenessSecs),
      maxPriceMoveBps: L.maxPriceMoveBps, refundAfterSecs: new BN(L.refundAfterSecs),
    }).accountsPartial({ authority: admin.publicKey, market, collateralMint: usdc, vault: P.vault(market), programData: programData() }).rpc();
    const restricted = cfg.restricted.slice(0, 8).map((s) => new PublicKey(s));
    sigs.setRestricted = await program.methods.setRestricted(restricted).accountsPartial({ authority: admin.publicKey, market }).rpc();
    try { sigs.updatePrice = (await pushLivePrice(mint)).sig; } catch (e: any) { sigs.updatePriceError = e.message; }
    return NextResponse.json({ market: market.toBase58(), signatures: sigs });
  } catch (e: any) { return NextResponse.json({ error: e?.error?.errorCode?.code ?? e.message }, { status: 500 }); }
}
