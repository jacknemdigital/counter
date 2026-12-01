import { NextResponse } from "next/server";
import { PublicKey, Transaction, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, createAssociatedTokenAccountIdempotentInstruction, createMintToInstruction } from "@solana/spl-token";
import { serverCtx, usdcMint } from "../../../lib/server";
import { USDC } from "../../../lib/client";
export const dynamic = "force-dynamic";

/** Sustainable devnet faucet: returns a transaction that the USER pays for (fee + token-account rent).
 *  The keeper only co-signs the test-USDC mint instruction, so the faucet costs the keeper nothing. */
export async function POST(req: Request) {
  try {
    const { owner } = await req.json();
    const ownerPk = new PublicKey(owner);
    const { conn, admin } = serverCtx();
    const usdc = usdcMint();
    const ata = getAssociatedTokenAddressSync(usdc, ownerPk);
    const [sol, bal] = await Promise.all([
      conn.getBalance(ownerPk),
      conn.getTokenAccountBalance(ata).then((r) => Number(r.value.amount)).catch(() => 0),
    ]);
    if (bal >= 500 * USDC) return NextResponse.json({ error: "wallet already holds >= 500 test-USDC" }, { status: 429 });
    if (sol < 0.003 * LAMPORTS_PER_SOL) return NextResponse.json({ error: "This wallet needs a little devnet SOL for fees first: get it free at faucet.solana.com (select Devnet)." }, { status: 400 });
    const tx = new Transaction().add(
      createAssociatedTokenAccountIdempotentInstruction(ownerPk, ata, ownerPk, usdc),
      createMintToInstruction(usdc, ata, admin.publicKey, 500 * USDC),
    );
    tx.feePayer = ownerPk;
    const bh = await conn.getLatestBlockhash("confirmed");
    tx.recentBlockhash = bh.blockhash;
    tx.partialSign(admin);
    return NextResponse.json({ tx: tx.serialize({ requireAllSignatures: false }).toString("base64"), lastValidBlockHeight: bh.lastValidBlockHeight });
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
}
