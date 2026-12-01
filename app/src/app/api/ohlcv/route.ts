import { NextResponse } from "next/server";
import { cgGet, getPools } from "../../../../../intel/src/coingecko";
export const dynamic = "force-dynamic";
const TF: Record<string, [string, number]> = { "15m": ["minute", 15], "1h": ["hour", 1], "4h": ["hour", 4], "1d": ["day", 1] };
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const mint = (sp.get("mint") || "").trim();
  const tf = TF[sp.get("tf") || "1h"];
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint) || !tf) return NextResponse.json({ error: "bad mint or tf" }, { status: 400 });
  try {
    const pools = (await getPools(mint)).sort((a, b) => b.reserveUsd - a.reserveUsd);
    if (!pools[0]) return NextResponse.json({ pool: null, candles: [] });
    const j = await cgGet(`/networks/solana/pools/${pools[0].address}/ohlcv/${tf[0]}?aggregate=${tf[1]}&limit=300&currency=usd&token=${mint}`, 120);
    const list: number[][] = j?.data?.attributes?.ohlcv_list ?? [];
    const candles = list.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v })).sort((a, b) => a.t - b.t);
    return NextResponse.json({ pool: pools[0].address, dex: pools[0].dex, candles });
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 502 }); }
}
