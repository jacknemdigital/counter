import { PublicKey } from "@solana/web3.js";
import { USDC } from "./client";

export const tu = (n: any) => Number(n.toString()) / USDC;
export const isLongSide = (s: any) => "long" in s;
export const sideName = (s: any): "long" | "short" => (isLongSide(s) ? "long" : "short");
export type Acc<T = any> = { publicKey: PublicKey; account: T };

export type Demand = { restingLongs: number; restingShorts: number; listedLong: number; listedShort: number; listings: number; orders: number; total: number };
/** Real on-chain unmatched collateral for one market: resting orders plus exit listings (collateral per side of the listed position). */
export function demandFor(market: PublicKey, orders: Acc[], listings: Acc[], listingPos: Map<string, any>): Demand {
  const d: Demand = { restingLongs: 0, restingShorts: 0, listedLong: 0, listedShort: 0, listings: 0, orders: 0, total: 0 };
  for (const o of orders) {
    if (!o.account.market.equals(market)) continue;
    d.orders++;
    if (isLongSide(o.account.side)) d.restingLongs += tu(o.account.remaining); else d.restingShorts += tu(o.account.remaining);
  }
  for (const l of listings) {
    if (!l.account.market.equals(market)) continue;
    d.listings++;
    const p = listingPos.get(l.account.position.toBase58());
    const c = p ? tu(p.collateralPerSide) : 0;
    if (isLongSide(l.account.side)) d.listedLong += c; else d.listedShort += c;
  }
  d.total = d.restingLongs + d.restingShorts + d.listedLong + d.listedShort;
  return d;
}
/** What a trader can do right now. Taking a resting long means going short, and vice versa. */
export function executableText(d: Demand): string {
  const parts: string[] = [];
  const shortAvail = d.restingLongs, longAvail = d.restingShorts;
  if (shortAvail > 0) parts.push(`Short now: ${fmt(shortAvail)} test-USDC available (resting longs)`);
  if (longAvail > 0) parts.push(`Long now: ${fmt(longAvail)} test-USDC available (resting shorts)`);
  if (d.listings > 0) parts.push(`${d.listings} position${d.listings === 1 ? "" : "s"} for sale`);
  return parts.length ? parts.join(" · ") : "No resting orders — post the first long or short";
}
const fmt = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

export const restrictedOf = (m: any): string[] => (m?.restrictedCount ? m.restricted.slice(0, m.restrictedCount).map((k: PublicKey) => k.toBase58()) : []);
export const PAUSE_REASON = ["", "Paused by admin", "Paused by circuit breaker"];

/** Normalised row used by the UI regardless of which API produced it. */
export type UniRow = {
  mint: string; name: string; symbol: string; imageUrl: string | null; priceUsd: number | null; marketCapUsd: number | null; fdvUsd: number | null;
  liquidityUsd: number | null; volume24hUsd: number | null; volume?: any; volumeSpike?: number | null;
  change: { m5: number | null; h1: number | null; h6: number | null; h24: number | null };
  poolCount?: number; poolAgeDays?: number | null; liquidityChangePct?: number | null; activityScore?: number;
  screen?: { tier: "eligible" | "watch" | "ineligible" | "insufficient"; factors: { key: string; label: string; value: any; status: string; detail: string }[] };
};

/** Seconds since the on-chain oracle price was last updated (null when never priced). */
export function oracleAgeSecs(market: any, nowSecs: number = Math.floor(Date.now() / 1000)): number | null {
  const t = market?.lastPriceTs ? Number(market.lastPriceTs.toString()) : 0;
  return t > 0 ? Math.max(0, nowSecs - t) : null;
}
