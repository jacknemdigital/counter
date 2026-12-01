import { NextResponse } from "next/server";
import { aggregatePrice } from "../../../../../intel/src/oracle";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const mint = new URL(req.url).searchParams.get("mint") ?? "";
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) return NextResponse.json({ error: "invalid mint" }, { status: 400 });
  try {
    return NextResponse.json(await aggregatePrice(mint));
  } catch (e: any) {
    return NextResponse.json({ error: String(e.message ?? e) }, { status: 502 });
  }
}
