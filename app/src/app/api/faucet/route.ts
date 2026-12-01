import { NextResponse } from "next/server";
import { PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL, sendAndConfirmTransaction } from "@solana/web3.js";
import { getOrCreateAssociatedTokenAccount, mintTo } from "@solana/spl-token";
import { serverCtx, usdcMint } from "../../../lib/server";
import { USDC } from "../../../lib/client";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  try {
    const { owner } = await req.json();
    const ownerPk = new PublicKey(owner);
    const { conn, admin } = serverCtx();
    const usdc = usdcMint();
    const out: any = { signatures: {} };
    // SOL drip is off by default on public deployments (users get SOL from faucet.solana.com).
    if (process.env.FAUCET_SEND_SOL === "true" && (await conn.getBalance(ownerPk)) < 0.02 * LAMPORTS_PER_SOL) {
      out.signatures.sol = await sendAndConfirmTransaction(conn, new Transaction().add(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: ownerPk, lamports: 0.05 * LAMPORTS_PER_SOL })), [admin]);
    }
    const ata = await getOrCreateAssociatedTokenAccount(conn, admin, usdc, ownerPk);
    if (Number(ata.amount) >= 500 * USDC) return NextResponse.json({ error: "wallet already holds >= 500 test-USDC" }, { status: 429 });
    out.signatures.mint = await mintTo(conn, admin, usdc, ata.address, admin, 500 * USDC);
    return NextResponse.json(out);
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
}
