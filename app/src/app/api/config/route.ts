import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";
export async function GET() {
  return NextResponse.json({
    createMarketEnabled: process.env.DISABLE_CREATE_MARKET !== "true",
    maxAutoMarkets: Math.max(1, parseInt(process.env.MAX_AUTO_MARKETS ?? "25") || 25),
  });
}
