// CoinGecko on-chain (GeckoTerminal) API client. Server-side only: keys never reach the browser.
//  COINGECKO_PRO_API_KEY  -> pro-api.coingecko.com/api/v3/onchain (Analyst plan)
//  COINGECKO_DEMO_API_KEY -> api.coingecko.com/api/v3/onchain
//  neither                -> api.geckoterminal.com/api/v2 (public, ~30 req/min)
import * as fs from "fs";
import * as path from "path";
import * as crypto from "crypto";

const PRO = process.env.COINGECKO_PRO_API_KEY;
const DEMO = process.env.COINGECKO_DEMO_API_KEY;
export const CG_SOURCE = PRO ? "coingecko-pro" : DEMO ? "coingecko-demo" : "geckoterminal-public";
const BASE = PRO
  ? "https://pro-api.coingecko.com/api/v3/onchain"
  : DEMO
  ? "https://api.coingecko.com/api/v3/onchain"
  : "https://api.geckoterminal.com/api/v2";
const HEADERS: Record<string, string> = { accept: "application/json" };
if (PRO) HEADERS["x-cg-pro-api-key"] = PRO;
else if (DEMO) HEADERS["x-cg-demo-api-key"] = DEMO;
const MIN_GAP_MS = PRO ? 150 : 2100;
const CACHE_DIR = process.env.CG_CACHE_DIR || (process.env.VERCEL ? "/tmp/cg" : path.join(process.cwd(), ".cache", "cg"));

let last = 0;
async function throttle() {
  const wait = last + MIN_GAP_MS - Date.now();
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  last = Date.now();
}

/** GET with on-disk cache (ttlSec) and one retry on 429. */
export async function cgGet(p: string, ttlSec = 60): Promise<any> {
  const key = crypto.createHash("sha1").update(BASE + p).digest("hex");
  const file = path.join(CACHE_DIR, key + ".json");
  try {
    const st = fs.statSync(file);
    if (Date.now() - st.mtimeMs < ttlSec * 1000) return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {}
  for (let attempt = 0; attempt < 2; attempt++) {
    await throttle();
    const res = await fetch(BASE + p, { headers: HEADERS });
    if (res.status === 429 && attempt === 0) { await new Promise((r) => setTimeout(r, 15_000)); continue; }
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`CoinGecko ${res.status} for ${p}`);
    const json = await res.json();
    try { // best effort: serverless hosts may have a read-only filesystem
      fs.mkdirSync(CACHE_DIR, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(json));
    } catch {}
    return json;
  }
  throw new Error(`CoinGecko rate limited for ${p}`);
}

const num = (x: any) => (x === null || x === undefined || x === "" ? null : Number(x));

export interface TokenData {
  mint: string; name: string; symbol: string; decimals: number;
  priceUsd: number | null; marketCapUsd: number | null; fdvUsd: number | null;
  reserveUsd: number | null; volume24hUsd: number | null;
}
export interface PoolData {
  address: string; name: string; dex: string; reserveUsd: number; volume24hUsd: number;
  tokenPriceUsd: number | null; createdAt: string | null; isBase: boolean;
}
export interface Candle { t: number; o: number; h: number; l: number; c: number; v: number }

export async function getToken(mint: string): Promise<TokenData | null> {
  const j = await cgGet(`/networks/solana/tokens/${mint}`, 60);
  if (!j?.data) return null;
  const a = j.data.attributes;
  return {
    mint, name: a.name, symbol: a.symbol, decimals: a.decimals,
    priceUsd: num(a.price_usd), marketCapUsd: num(a.market_cap_usd), fdvUsd: num(a.fdv_usd),
    reserveUsd: num(a.total_reserve_in_usd), volume24hUsd: num(a.volume_usd?.h24),
  };
}

export async function getTokenInfo(mint: string): Promise<any | null> {
  const j = await cgGet(`/networks/solana/tokens/${mint}/info`, 3600);
  return j?.data?.attributes ?? null;
}

export async function getPools(mint: string): Promise<PoolData[]> {
  const j = await cgGet(`/networks/solana/tokens/${mint}/pools?page=1`, 120);
  return (j?.data ?? []).map((p: any) => {
    const a = p.attributes;
    const isBase = p.relationships?.base_token?.data?.id === `solana_${mint}`;
    return {
      address: a.address, name: a.name, dex: p.relationships?.dex?.data?.id ?? "?",
      reserveUsd: num(a.reserve_in_usd) ?? 0, volume24hUsd: num(a.volume_usd?.h24) ?? 0,
      tokenPriceUsd: num(isBase ? a.base_token_price_usd : a.quote_token_price_usd),
      createdAt: a.pool_created_at ?? null, isBase,
    };
  });
}

/** Hourly candles priced in USD for `mint` (whichever side of the pool it is on). */
export async function getHourlyCandles(pool: string, mint: string, limit = 168): Promise<Candle[]> {
  const j = await cgGet(`/networks/solana/pools/${pool}/ohlcv/hour?aggregate=1&limit=${limit}&currency=usd&token=${mint}`, 900);
  const list: number[][] = j?.data?.attributes?.ohlcv_list ?? [];
  return list.map(([t, o, h, l, c, v]) => ({ t, o, h, l, c, v })).sort((a, b) => a.t - b.t);
}

/** Top Solana pools by 24h volume: used for candidate discovery. */
export async function getTopSolanaPools(page = 1): Promise<any[]> {
  const j = await cgGet(`/networks/solana/pools?page=${page}&sort=h24_volume_usd_desc`, 600);
  return j?.data ?? [];
}
