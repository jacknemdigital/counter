// Server-only: GeckoTerminal-format row mapping + cheap pre-screen. Read-only.
export type Row = {
  mint: string; name: string; symbol: string; imageUrl: string | null;
  priceUsd: number | null; change24h: number | null; marketCapUsd: number | null; isFdv: boolean;
  liquidityUsd: number | null; volume24hUsd: number | null; poolCreatedAt: string | null;
  source?: "trending" | "top"; prescreen?: "eligible" | "ineligible" | "insufficient";
};
const num = (x: any) => (x === null || x === undefined || x === "" || isNaN(Number(x)) ? null : Number(x));
const img = (u: any) => (typeof u === "string" && u.startsWith("http") && !u.includes("missing") ? u : null);
export const MAJORS = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB",
]);

/** Cheap subset of the real eligibility rules. NOT the full assessment. */
export function prescreen(r: Row): Row["prescreen"] {
  if (r.marketCapUsd == null || r.liquidityUsd == null || r.volume24hUsd == null || !r.poolCreatedAt) return "insufficient";
  const ageDays = (Date.now() - Date.parse(r.poolCreatedAt)) / 86_400_000;
  const ok = r.liquidityUsd >= 50_000 && r.volume24hUsd >= 25_000 && r.marketCapUsd >= 100_000 && r.marketCapUsd <= 250_000_000 && ageDays >= 7;
  return ok ? "eligible" : "ineligible";
}

export function rowsFromPools(j: any, source: Row["source"]): Row[] {
  const toks = new Map<string, any>();
  for (const i of j?.included ?? []) if (i.type === "token") toks.set(i.id, i.attributes);
  const out: Row[] = [];
  for (const p of j?.data ?? []) {
    const a = p.attributes;
    const id: string | undefined = p.relationships?.base_token?.data?.id;
    if (!id) continue;
    const mint = id.replace(/^solana_/, "");
    const t = toks.get(id) ?? {};
    const mc = num(a.market_cap_usd);
    const row: Row = {
      mint, name: t.name ?? a.name?.split(" / ")[0] ?? mint.slice(0, 6), symbol: t.symbol ?? "?", imageUrl: img(t.image_url),
      priceUsd: num(a.base_token_price_usd), change24h: num(a.price_change_percentage?.h24),
      marketCapUsd: mc ?? num(a.fdv_usd), isFdv: mc == null && num(a.fdv_usd) != null,
      liquidityUsd: num(a.reserve_in_usd), volume24hUsd: num(a.volume_usd?.h24), poolCreatedAt: a.pool_created_at ?? null, source,
    };
    out.push(row);
  }
  return out;
}

export function rowsFromTokens(j: any): Row[] {
  const pools = new Map<string, any>();
  for (const i of j?.included ?? []) if (i.type === "pool") pools.set(i.id, i.attributes);
  return (j?.data ?? []).map((t: any) => {
    const a = t.attributes;
    const top = pools.get(t.relationships?.top_pools?.data?.[0]?.id);
    const mc = num(a.market_cap_usd);
    const row: Row = {
      mint: a.address, name: a.name, symbol: a.symbol, imageUrl: img(a.image_url),
      priceUsd: num(a.price_usd), change24h: num(top?.price_change_percentage?.h24),
      marketCapUsd: mc ?? num(a.fdv_usd), isFdv: mc == null && num(a.fdv_usd) != null,
      liquidityUsd: num(a.total_reserve_in_usd), volume24hUsd: num(a.volume_usd?.h24), poolCreatedAt: top?.pool_created_at ?? null,
    };
    row.prescreen = prescreen(row);
    return row;
  });
}
