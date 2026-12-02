import { NextResponse } from "next/server";
import * as fs from "fs";
import * as path from "path";
import { cgGet, getPools } from "../../../../../intel/src/coingecko";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const TF: Record<string, [string, number, number]> = { // [GT timeframe, aggregate, cache TTL seconds]
  "15m": ["minute", 15, 120], "1h": ["hour", 1, 300], "4h": ["hour", 4, 900], "1d": ["day", 1, 1800],
};
type Candle = { t: number; o: number; h: number; l: number; c: number; v: number };
type Payload = { pool: string | null; dex?: string; candles: Candle[]; fetchedAt: number };

// per-instance memory cache + in-flight dedupe (the CDN cache headers below share results across instances)
const mem = new Map<string, Payload>();
const inflight = new Map<string, Promise<Payload>>();
const poolCache = new Map<string, { at: number; pool: { address: string; dex: string } | null }>();

/** Drop malformed rows (never invent any), dedupe by timestamp (keep the last), sort ascending. */
function cleanCandles(list: unknown): Candle[] {
  if (!Array.isArray(list)) return [];
  const byT = new Map<number, Candle>();
  for (const row of list) {
    if (!Array.isArray(row) || row.length < 5) continue;
    const [t, o, h, l, c, v] = row.map(Number);
    if (![t, o, h, l, c].every((x) => Number.isFinite(x) && x > 0)) continue;
    if (h < Math.max(o, c, l) || l > Math.min(o, c, h)) continue;
    byT.set(Math.floor(t), { t: Math.floor(t), o, h, l, c, v: Number.isFinite(v) ? v : 0 });
  }
  return [...byT.values()].sort((a, b) => a.t - b.t);
}

// Deepest pool per mint from the discovery snapshot: saves one CoinGecko request per chart for 1,385 known tokens.
let snapshotPools: Map<string, { address: string; dex: string }> | null = null;
function snapshotPool(mint: string) {
  if (!snapshotPools) {
    snapshotPools = new Map();
    for (const f of [path.join(process.cwd(), "..", "intel/data/universe.json"), path.join(process.cwd(), "intel/data/universe.json")]) {
      try {
        const u = JSON.parse(fs.readFileSync(f, "utf8"));
        for (const t of u.tokens ?? []) if (t.pools?.[0]?.address) snapshotPools.set(t.mint, { address: t.pools[0].address, dex: t.pools[0].dex });
        break;
      } catch {}
    }
  }
  return snapshotPools.get(mint) ?? null;
}

async function deepestPool(mint: string, allowSnapshot = true) {
  const hit = poolCache.get(mint);
  if (hit && Date.now() - hit.at < 30 * 60_000) return hit.pool;
  const snap = allowSnapshot ? snapshotPool(mint) : null;
  if (snap) return snap; // not cached: validated by the candles it returns (see load)
  const pools = (await getPools(mint)).sort((a, b) => b.reserveUsd - a.reserveUsd);
  const pool = pools[0] ? { address: pools[0].address, dex: pools[0].dex } : null;
  poolCache.set(mint, { at: Date.now(), pool });
  return pool;
}

async function fetchPool(pool: { address: string; dex: string }, mint: string, tfKey: string): Promise<Payload> {
  const [frame, agg, ttl] = TF[tfKey];
  const j = await cgGet(`/networks/solana/pools/${pool.address}/ohlcv/${frame}?aggregate=${agg}&limit=300&currency=usd&token=${mint}`, ttl);
  return { pool: pool.address, dex: pool.dex, candles: cleanCandles(j?.data?.attributes?.ohlcv_list), fetchedAt: Date.now() };
}
async function load(mint: string, tfKey: string): Promise<Payload> {
  const pool = await deepestPool(mint);
  if (!pool) return { pool: null, candles: [], fetchedAt: Date.now() };
  const first = await fetchPool(pool, mint, tfKey);
  // a snapshot pool can go stale (liquidity migrates): accept it only if it has candles from the last 3 days
  const recent = first.candles.length && Date.now() / 1000 - first.candles[first.candles.length - 1].t < 3 * 86_400;
  const cached = poolCache.get(mint);
  if (recent) { if (!cached) poolCache.set(mint, { at: Date.now(), pool }); return first; }
  const live = await deepestPool(mint, false);
  if (!live || live.address === pool.address) return first;
  poolCache.set(mint, { at: Date.now(), pool: live });
  return fetchPool(live, mint, tfKey);
}

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const mint = (sp.get("mint") || "").trim();
  const tfKey = sp.get("tf") || "1h";
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(mint) || !TF[tfKey]) return NextResponse.json({ error: "bad mint or tf" }, { status: 400 });
  const ttl = TF[tfKey][2];
  const key = `${mint}|${tfKey}`;
  const cached = mem.get(key);
  const headers = { "Cache-Control": `public, s-maxage=${ttl}, stale-while-revalidate=${ttl * 6}` };
  if (cached && cached.candles.length && Date.now() - cached.fetchedAt < ttl * 1000) return NextResponse.json(cached, { headers });
  if (!inflight.has(key)) inflight.set(key, load(mint, tfKey).finally(() => inflight.delete(key)));
  try {
    const data = await inflight.get(key)!;
    if (data.candles.length || !cached) mem.set(key, data);
    const out = data.candles.length || !cached ? data : cached;
    // never let the CDN cache an empty result (could be a transient upstream gap)
    return NextResponse.json(out, { headers: out.candles.length ? headers : { "Cache-Control": "no-store" } });
  } catch (e: any) {
    if (cached) return NextResponse.json({ ...cached, stale: true }, { headers: { "Cache-Control": "no-store" } });
    return NextResponse.json({ error: "Price history temporarily unavailable (CoinGecko rate limit or outage).", retryable: true }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
