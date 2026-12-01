"use client";
import { useEffect, useState } from "react";
import type { UniRow } from "./market";

const cache = new Map<string, UniRow | null>();
const key = (m: string[]) => m.join(",");

/** Resolve universe rows for specific mints (exact-mint query), with a CoinGecko /api/tokens fallback. Cached per session. */
export function useRowsFor(mints: string[]) {
  const [, tick] = useState(0);
  const k = key(mints);
  useEffect(() => {
    let dead = false;
    const need = mints.filter((m) => !cache.has(m));
    if (!need.length) return;
    (async () => {
      await Promise.all(need.map(async (m) => {
        try {
          const j = await (await fetch(`/api/universe?view=all&q=${m}&pageSize=1`)).json();
          const r = j.rows?.find((x: any) => x.mint === m);
          cache.set(m, r ?? null);
        } catch { /* leave unset so a later render retries */ }
      }));
      const miss = need.filter((m) => cache.get(m) === null).slice(0, 30);
      if (miss.length) {
        try {
          const j = await (await fetch(`/api/tokens?mints=${miss.join(",")}`)).json();
          for (const t of j.rows ?? []) {
            cache.set(t.mint, { mint: t.mint, name: t.name, symbol: t.symbol, imageUrl: t.imageUrl, priceUsd: t.priceUsd, marketCapUsd: t.isFdv ? null : t.marketCapUsd, fdvUsd: t.isFdv ? t.marketCapUsd : null, liquidityUsd: t.liquidityUsd, volume24hUsd: t.volume24hUsd, change: { m5: null, h1: null, h6: null, h24: t.change24h } });
          }
        } catch {}
      }
      if (!dead) tick((x) => x + 1);
    })();
    return () => { dead = true; };
  }, [k]); // eslint-disable-line
  return new Map(mints.map((m) => [m, cache.get(m) ?? null] as const));
}

export function useLocal<T>(k: string, init: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(init);
  useEffect(() => { try { const s = localStorage.getItem(k); if (s != null) setV(JSON.parse(s)); } catch {} }, [k]);
  return [v, (x: T) => { setV(x); try { localStorage.setItem(k, JSON.stringify(x)); } catch {} }];
}
