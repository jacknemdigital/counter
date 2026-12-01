import { NextResponse } from "next/server";
import { pushLivePrice } from "../../../lib/server";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  try {
    const { mint } = await req.json();
    return NextResponse.json(await pushLivePrice(mint));
  } catch (e: any) { return NextResponse.json({ error: e?.error?.errorCode?.code ?? e.message }, { status: 500 }); }
}
