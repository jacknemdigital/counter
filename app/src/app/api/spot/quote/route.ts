import { NextResponse } from "next/server";
import { B58, SpotError, quote } from "../../../../lib/spotServer";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
const bad = (m: string) => NextResponse.json({ error: m, code: "BAD_INPUT" }, { status: 400 });
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const mint = q.get("mint") ?? "", side = q.get("side") ?? "", qa = (q.get("quote") ?? "USDC").toUpperCase(), amount = (q.get("amount") ?? "").trim();
  const slip = Number(q.get("slippageBps") ?? 100);
  if (!B58.test(mint)) return bad("Invalid mint");
  if (side !== "buy" && side !== "sell") return bad("side must be buy or sell");
  if (qa !== "USDC" && qa !== "SOL") return bad("quote must be USDC or SOL");
  if (!/^\d{1,12}(\.\d{1,12})?$/.test(amount) || Number(amount) <= 0) return bad("Invalid amount");
  if (!Number.isInteger(slip) || slip < 1 || slip > 5000) return bad("slippageBps must be an integer from 1 to 5000");
  try { return NextResponse.json(await quote(mint, side, qa as "USDC" | "SOL", amount, slip)); }
  catch (e: any) {
    if (e instanceof SpotError) return NextResponse.json({ error: e.message, code: e.code }, { status: e.status });
    return NextResponse.json({ error: e?.message ?? "Upstream error", code: "UPSTREAM" }, { status: 502 });
  }
}
