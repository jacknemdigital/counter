import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";
export async function GET() {
  return NextResponse.json({ createMarketEnabled: process.env.ENABLE_CREATE_MARKET === "true" });
}
