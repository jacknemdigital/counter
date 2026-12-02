import { NextResponse } from "next/server";
import { assessMint } from "../../../../../intel/src/assess";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Interactive assessment: bounded so the page never waits indefinitely on rate-limited upstreams.
const cache = new Map<string, { at: number; data: any }>();
const inflight = new Map<string, Promise<any>>();
export async function GET(req: Request) {
  const mint = new URL(req.url).searchParams.get("mint")?.trim();
  if (!mint || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint)) return NextResponse.json({ error: "valid mint required" }, { status: 400 });
  const hit = cache.get(mint);
  if (hit && Date.now() - hit.at < 10 * 60_000) return NextResponse.json(hit.data);
  if (!inflight.has(mint)) {
    const p = assessMint(mint, { maxSigPages: 1 }).then((d) => { cache.set(mint, { at: Date.now(), data: d }); return d; }).finally(() => inflight.delete(mint));
    p.catch(() => {});
    inflight.set(mint, p);
  }
  try {
    const data = await Promise.race([inflight.get(mint)!, new Promise((_, rej) => setTimeout(() => rej(new Error("Assessment is taking longer than usual (data provider rate limit). Please retry in a moment.")), 20_000))]);
    return NextResponse.json(data);
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 503 }); }
}
