import { NextResponse } from "next/server";
import { pushAggregatedPrice, LimitError, rateLimit, clientIp } from "../../../lib/server";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  try {
    const { mint } = await req.json();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(mint))) return NextResponse.json({ error: "invalid mint" }, { status: 400 });
    if (!rateLimit("price:" + clientIp(req), 20, 60_000)) return NextResponse.json({ error: "too many requests; try again in a minute" }, { status: 429 });
    return NextResponse.json(await pushAggregatedPrice(mint));
  } catch (e: any) {
    if (e instanceof LimitError) return NextResponse.json({ error: e.message }, { status: 429 });
    return NextResponse.json({ error: e?.error?.errorCode?.code ?? e.message }, { status: 500 }); }
}
