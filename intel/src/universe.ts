// Universe crawler: aggregates Solana pools from several GeckoTerminal-format feeds into per-token rows.
import * as fs from "fs";
import * as path from "path";
import { cgGet, CG_SOURCE } from "./coingecko";
import { screenToken, activityScore, type Screen } from "./eligibility";

export interface TokenRow {
  mint: string; name: string; symbol: string; imageUrl: string | null;
  priceUsd: number | null; marketCapUsd: number | null; fdvUsd: number | null;
  liquidityUsd: number; volume24hUsd: number;
  change: { m5: number | null; h1: number | null; h6: number | null; h24: number | null };
  txns24h: { buys: number; sells: number } | null;
  volume: { m5: number; h1: number; h6: number; h24: number };
  volumeSpike: number | null; // h1 volume / (h24 / 24)
  liquidityChangePct: number | null; prevSnapshotAt: string | null; // vs previous universe.json snapshot only
  activityScore: number;
  poolCount: number;
  pools: { address: string; dex: string; liquidityUsd: number; priceUsd: number | null; createdAt: string | null }[];
  poolAgeDays: number | null; liquidityConcentration: number | null; priceDivergence: number | null;
  authorities: { mintAuthority: string | null; freezeAuthority: string | null; tokenProgram: "spl-token" | "token-2022" | "unknown"; extensions?: string[] };
  sources: string[];
  screen: Screen;
}

export const DENYLIST = new Set([
  "So11111111111111111111111111111111111111112", // wSOL
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // PYUSD
  "USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA", // USDS
  "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN", // JUP
  "mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So", // mSOL
  "J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn", // jitoSOL
  "7dHbWXmci3dT8UFYWYZweBLXgycu7Y3iL6trKn1Y7ARj", // stSOL
  "3NZ9JMVBmGAqocybic2c7LQCJScmgsAZ6vQqTDzcqmJh", // WBTC
  "7vfCXTUXx5WJV5JADk17DUJ4ksgau7utNKj4b963voxs", // WETH
  "cbbtcf3aa214zXHbiAZQwf4122FBYbraNdFqgw4iMij", // cbBTC
]);
const SPL = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const T22 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const num = (x: any) => (x === null || x === undefined || x === "" || isNaN(Number(x)) ? null : Number(x));
const img = (u: any) => (typeof u === "string" && u.startsWith("http") && !u.includes("missing") ? u : null);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Acc {
  mint: string; name: string; symbol: string; imageUrl: string | null; marketCap: number | null; fdv: number | null;
  price: number | null; sources: Set<string>; pools: Map<string, { address: string; dex: string; liq: number; vol: number; price: number | null; createdAt: string | null; change: any; txns: any; vols: any }>;
}

function ingest(map: Map<string, Acc>, j: any, source: string) {
  const toks = new Map<string, any>();
  for (const i of j?.included ?? []) if (i.type === "token") toks.set(i.id, i.attributes);
  for (const p of j?.data ?? []) {
    const a = p.attributes; if (!a) continue;
    const dex = p.relationships?.dex?.data?.id ?? "?";
    for (const side of ["base", "quote"] as const) {
      const id: string | undefined = p.relationships?.[`${side}_token`]?.data?.id;
      if (!id) continue;
      const mint = id.replace(/^solana_/, "");
      if (DENYLIST.has(mint)) continue;
      const t = toks.get(id) ?? {};
      let e = map.get(mint);
      if (!e) {
        e = { mint, name: t.name ?? mint.slice(0, 6), symbol: t.symbol ?? "?", imageUrl: null, marketCap: null, fdv: null, price: null, sources: new Set(), pools: new Map() };
        map.set(mint, e);
      }
      e.sources.add(source);
      if (t.name) { e.name = t.name; e.symbol = t.symbol ?? e.symbol; }
      e.imageUrl = e.imageUrl ?? img(t.image_url);
      if (side === "base") { // pool-level cap/fdv describe the base token only
        e.marketCap = e.marketCap ?? num(a.market_cap_usd) ?? num(t.market_cap_usd);
        e.fdv = e.fdv ?? num(a.fdv_usd) ?? num(t.fdv_usd);
      } else {
        e.marketCap = e.marketCap ?? num(t.market_cap_usd);
        e.fdv = e.fdv ?? num(t.fdv_usd);
      }
      const price = num(side === "base" ? a.base_token_price_usd : a.quote_token_price_usd) ?? num(t.price_usd);
      if (!e.pools.has(a.address)) {
        e.pools.set(a.address, {
          address: a.address, dex, liq: num(a.reserve_in_usd) ?? 0, vol: num(a.volume_usd?.h24) ?? 0, price,
          createdAt: a.pool_created_at ?? null, vols: a.volume_usd ?? {}, change: a.price_change_percentage ?? {}, txns: a.transactions?.h24 ?? null,
        });
      }
      e.price = e.price ?? price;
    }
  }
}

async function fetchAuthorities(mints: string[], stats: { rpcCalls: number }) {
  const out = new Map<string, TokenRow["authorities"]>();
  const rpc = process.env.SOLANA_MAINNET_RPC || "https://api.mainnet-beta.solana.com";
  for (let i = 0; i < mints.length; i += 100) {
    const batch = mints.slice(i, i + 100);
    try {
      stats.rpcCalls++;
      const res = await fetch(rpc, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getMultipleAccounts", params: [batch, { encoding: "jsonParsed" }] }),
      });
      const j: any = await res.json();
      const vals: any[] = j?.result?.value;
      if (!vals) throw new Error(JSON.stringify(j?.error ?? j).slice(0, 120));
      vals.forEach((v, k) => {
        if (!v) return;
        const info = v.data?.parsed?.info;
        const tokenProgram = v.owner === SPL ? "spl-token" : v.owner === T22 ? "token-2022" : "unknown";
        if (!info) return;
        const exts: string[] = (info.extensions ?? []).map((x: any) => x.extension).filter(Boolean);
        out.set(batch[k], { mintAuthority: info.mintAuthority ?? null, freezeAuthority: info.freezeAuthority ?? null, tokenProgram, ...(exts.length ? { extensions: exts } : {}) });
      });
    } catch (e: any) {
      console.warn(`rpc batch ${i} failed: ${e.message}`);
    }
    await sleep(300);
  }
  return out;
}

export interface CrawlOpts { trendingPages?: number; newPages?: number; volPages?: number; txPages?: number; dexes?: number; dexPages?: number; ttlSec?: number; maxRequests?: number }

export async function crawlUniverse(opts: CrawlOpts = {}, prev?: { generatedAt: string; tokens: { mint: string; liquidityUsd: number }[] } | null) {
  const prevLiq = new Map((prev?.tokens ?? []).map((t) => [t.mint, t.liquidityUsd]));
  const o = { trendingPages: 10, newPages: 10, volPages: 10, txPages: 10, dexes: 8, dexPages: 10, ttlSec: 6 * 3600, maxRequests: 125, ...opts };
  const map = new Map<string, Acc>();
  let requestCount = 0;
  const inc = "include=base_token,quote_token";
  const get = async (p: string, source: string) => {
    if (requestCount >= o.maxRequests) return;
    requestCount++;
    try { ingest(map, await cgGet(p, o.ttlSec), source); } catch (e: any) { console.warn(`skip ${p}: ${e.message}`); }
  };
  for (let n = 1; n <= o.trendingPages; n++) await get(`/networks/solana/trending_pools?page=${n}&${inc}`, "trending");
  for (let n = 1; n <= o.newPages; n++) await get(`/networks/solana/new_pools?page=${n}&${inc}`, "new");
  for (let n = 1; n <= o.volPages; n++) await get(`/networks/solana/pools?page=${n}&sort=h24_volume_usd_desc&${inc}`, "volume");
  for (let n = 1; n <= o.txPages; n++) await get(`/networks/solana/pools?page=${n}&sort=h24_tx_count_desc&${inc}`, "activity");
  requestCount++;
  const dj = await cgGet(`/networks/solana/dexes?page=1`, o.ttlSec).catch(() => null);
  const dexIds: string[] = (dj?.data ?? []).map((d: any) => d.id).filter(Boolean);
  const prefer = ["raydium", "raydium-clmm", "orca", "meteora", "meteora-damm-v2", "pumpswap", "raydium-launchlab", "fluxbeam"];
  const chosen = [...prefer.filter((d) => dexIds.includes(d)), ...dexIds.filter((d) => !prefer.includes(d))].slice(0, o.dexes);
  for (const d of chosen) for (let n = 1; n <= o.dexPages; n++) await get(`/networks/solana/dexes/${d}/pools?page=${n}&${inc}`, `dex:${d}`);

  const now = Date.now();
  const rpcStats = { rpcCalls: 0 };
  const auth = await fetchAuthorities([...map.keys()], rpcStats);
  const tokens: TokenRow[] = [];
  for (const e of map.values()) {
    const pools = [...e.pools.values()].sort((a, b) => b.liq - a.liq);
    const deepest = pools[0];
    const liquidityUsd = pools.reduce((s, p) => s + p.liq, 0);
    const volume24hUsd = pools.reduce((s, p) => s + p.vol, 0);
    const deep = pools.filter((p) => p.liq >= 10_000 && p.price && p.price > 0).map((p) => p.price!).sort((a, b) => a - b);
    let priceDivergence: number | null = null;
    if (deep.length >= 2) {
      const med = deep.length % 2 ? deep[(deep.length - 1) / 2] : (deep[deep.length / 2 - 1] + deep[deep.length / 2]) / 2;
      priceDivergence = Math.max(...deep.map((p) => Math.abs(p - med) / med));
    }
    const vsum = (k: string) => pools.reduce((s, p) => s + (num(p.vols?.[k]) ?? 0), 0);
    const volume = { m5: vsum("m5"), h1: vsum("h1"), h6: vsum("h6"), h24: vsum("h24") };
    const volumeSpike = volume.h24 > 0 ? volume.h1 / (volume.h24 / 24) : null;
    const pl = prevLiq.get(e.mint);
    const liquidityChangePct = pl && pl > 0 ? (liquidityUsd - pl) / pl : null;
    const ch = deepest?.change ?? {};
    const tx = deepest?.txns;
    const row: Omit<TokenRow, "screen" | "activityScore"> = {
      mint: e.mint, name: e.name, symbol: e.symbol, imageUrl: e.imageUrl,
      priceUsd: deepest?.price ?? e.price, marketCapUsd: e.marketCap, fdvUsd: e.fdv, liquidityUsd, volume24hUsd,
      change: { m5: num(ch.m5), h1: num(ch.h1), h6: num(ch.h6), h24: num(ch.h24) },
      txns24h: tx ? { buys: Number(tx.buys) || 0, sells: Number(tx.sells) || 0 } : null,
      volume, volumeSpike, liquidityChangePct, prevSnapshotAt: liquidityChangePct != null ? prev!.generatedAt : null,
      poolCount: pools.length,
      pools: pools.slice(0, 5).map((p) => ({ address: p.address, dex: p.dex, liquidityUsd: p.liq, priceUsd: p.price, createdAt: p.createdAt })),
      poolAgeDays: deepest?.createdAt ? (now - Date.parse(deepest.createdAt)) / 86_400_000 : null,
      liquidityConcentration: deepest && liquidityUsd > 0 ? deepest.liq / liquidityUsd : null,
      priceDivergence,
      authorities: auth.get(e.mint) ?? { mintAuthority: null, freezeAuthority: null, tokenProgram: "unknown" },
      sources: [...e.sources],
    };
    const screen = screenToken(row);
    tokens.push({ ...row, screen, activityScore: activityScore({ change24h: row.change.h24, volumeSpike, volume24hUsd, tier: screen.tier }) });
  }
  tokens.sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  const stats = { analyzed: tokens.length, eligible: 0, watch: 0, ineligible: 0, insufficient: 0 };
  for (const t of tokens) stats[t.screen.tier]++;
  return { version: 1, generatedAt: new Date().toISOString(), source: CG_SOURCE, requestCount, rpcCalls: rpcStats.rpcCalls, stats, tokens };
}

if (require.main === module) {
  const dir = path.join(__dirname, "..", "data");
  let prev: any = null;
  try { prev = JSON.parse(fs.readFileSync(path.join(dir, "universe.json"), "utf8")); } catch {}
  crawlUniverse({}, prev).then((u) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "universe.json"), JSON.stringify(u));
    console.log(`tokens=${u.stats.analyzed} requests=${u.requestCount} rpc=${u.rpcCalls}`, u.stats);
  }).catch((e) => { console.error(e); process.exit(1); });
}
