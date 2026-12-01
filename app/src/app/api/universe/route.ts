import { NextResponse } from "next/server";
import * as fs from "fs";
import * as path from "path";

export const dynamic = "force-dynamic";

let cache: any = null;
function load() {
  if (cache) return cache;
  const cands = [
    path.join(process.cwd(), "..", "intel/data/universe.json"),
    path.join(process.cwd(), "intel/data/universe.json"),
  ];
  for (const c of cands) {
    try { cache = JSON.parse(fs.readFileSync(c, "utf8")); return cache; } catch {}
  }
  return null;
}

const SORTS: Record<string, (r: any) => number | null> = {
  liquidity: (r) => r.liquidityUsd, volume: (r) => r.volume24hUsd, mcap: (r) => r.marketCapUsd,
  change24h: (r) => r.change?.h24 ?? null, age: (r) => r.poolAgeDays,
};

export async function GET(req: Request) {
  const u = load();
  if (!u) return NextResponse.json({ error: "universe.json not found; run `npm run crawl`" }, { status: 503 });
  const sp = new URL(req.url).searchParams;
  const view = sp.get("view") ?? "all";
  const q = (sp.get("q") ?? "").trim();
  let sort = sp.get("sort") ?? "liquidity";
  let dir = sp.get("dir") === "asc" ? 1 : -1;
  const page = Math.max(1, parseInt(sp.get("page") ?? "1") || 1);
  const pageSize = Math.min(200, Math.max(1, parseInt(sp.get("pageSize") ?? "50") || 50));

  let rows: any[] = u.tokens;
  if (view === "trending") rows = rows.filter((r) => r.sources.includes("trending"));
  else if (view === "eligible") rows = rows.filter((r) => r.screen.tier === "eligible");
  else if (view === "new") { rows = rows.filter((r) => r.poolAgeDays != null); if (!sp.get("sort")) { sort = "age"; dir = 1; } }
  else if (view === "gainers" || view === "losers") {
    const iv = ["m5", "h1", "h6", "h24"].includes(sp.get("interval") ?? "") ? sp.get("interval")! : "h24";
    rows = rows.filter((r) => r.change?.[iv] != null);
    rows = [...rows].sort((a, b) => (view === "gainers" ? b.change[iv] - a.change[iv] : a.change[iv] - b.change[iv]));
    return page_(u, rows, page, pageSize, q);
  } else if (view === "volume-spikes") { rows = rows.filter((r) => r.volumeSpike != null && r.volume.h24 >= 10_000); if (!sp.get("sort")) sort = "spike"; }
  else if (view === "liquidity-changes") { rows = rows.filter((r) => r.liquidityChangePct != null); if (!sp.get("sort")) sort = "liqchg"; }
  else if (view === "new-eligible") { rows = rows.filter((r) => r.screen.tier === "eligible" && r.poolAgeDays != null); if (!sp.get("sort")) { sort = "age"; dir = 1; } }
  else if (view === "volume") { if (!sp.get("sort")) sort = "volume"; }
  const key = view === "movers" && !sp.get("sort") ? (r: any) => (r.change?.h24 == null ? null : Math.abs(r.change.h24)) : SORTS[sort] ?? SORTS.liquidity;
  rows = [...rows].sort((a, b) => {
    const x = key(a), y = key(b);
    if (x == null && y == null) return 0;
    if (x == null) return 1; if (y == null) return -1;
    return (x - y) * dir;
  });
  return page_(u, rows, page, pageSize, q);
}

function page_(u: any, rows: any[], page: number, pageSize: number, q: string) {
  if (q) {
    const ql = q.toLowerCase();
    rows = rows.filter((r) => r.mint === q || r.name.toLowerCase().startsWith(ql) || r.symbol.toLowerCase().startsWith(ql));
  }
  const total = rows.length;
  const out = rows.slice((page - 1) * pageSize, page * pageSize).map((r) => ({ ...r, pools: r.pools.slice(0, 3) }));
  return NextResponse.json({ generatedAt: u.generatedAt, stats: u.stats, total, page, pageSize, rows: out });
}
