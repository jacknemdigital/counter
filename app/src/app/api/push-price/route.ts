import { NextResponse } from "next/server";
import { pushAggregatedPrice } from "../../../lib/server";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  try {
    const { mint } = await req.json();
    if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(mint))) return NextResponse.json({ error: "invalid mint" }, { status: 400 });
    return NextResponse.json(await pushAggregatedPrice(mint));
  } catch (e: any) { return NextResponse.json({ error: e?.error?.errorCode?.code ?? e.message }, { status: 500 }); }
}
