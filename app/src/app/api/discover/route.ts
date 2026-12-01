import { NextResponse } from "next/server";
import { cgGet } from "../../../../../intel/src/coingecko";
import { rowsFromPools, prescreen, MAJORS, Row } from "../../../lib/gt";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const page = Math.min(5, Math.max(1, Number(new URL(req.url).searchParams.get("page")) || 1));
  try {
    const top = await cgGet(`/networks/solana/pools?page=${page}&sort=h24_volume_usd_desc&include=base_token`, 180);
    const trend = page === 1 ? await cgGet(`/networks/solana/trending_pools?include=base_token`, 180).catch(() => null) : null;
    const seen = new Set<string>();
    const rows: Row[] = [];
    for (const r of [...rowsFromPools(trend, "trending"), ...rowsFromPools(top, "top")]) {
      if (seen.has(r.mint) || MAJORS.has(r.mint) || (r.marketCapUsd != null && r.marketCapUsd > 250_000_000)) continue;
      seen.add(r.mint);
      r.prescreen = prescreen(r);
      rows.push(r);
    }
    return NextResponse.json({ page, rows });
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 502 }); }
}
