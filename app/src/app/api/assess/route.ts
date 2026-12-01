import { NextResponse } from "next/server";
import { assessMint } from "../../../../../intel/src/assess";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const mint = new URL(req.url).searchParams.get("mint")?.trim();
  if (!mint) return NextResponse.json({ error: "mint required" }, { status: 400 });
  try { return NextResponse.json(await assessMint(mint)); }
  catch (e: any) { return NextResponse.json({ error: e.message }, { status: 500 }); }
}
