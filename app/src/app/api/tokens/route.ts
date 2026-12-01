import { NextResponse } from "next/server";
import { cgGet } from "../../../../../intel/src/coingecko";
import { rowsFromTokens } from "../../../lib/gt";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const mints = (new URL(req.url).searchParams.get("mints") || "").split(",").map((s) => s.trim()).filter((s) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s)).slice(0, 30);
  if (!mints.length) return NextResponse.json({ rows: [] });
  try {
    const j = await cgGet(`/networks/solana/tokens/multi/${mints.join(",")}?include=top_pools`, 120);
    return NextResponse.json({ rows: rowsFromTokens(j) });
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 502 }); }
}
