// Server-only: Jupiter read-only quotes + mainnet read-only holdings. Never import from client components.
// No swap transaction is ever requested (no `taker`), so Jupiter returns `transaction: null`.
import { getToken } from "../../../intel/src/coingecko";

export const USDC_MAINNET = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const WSOL = "So11111111111111111111111111111111111111112";
export const B58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
export type SpotCode = "NO_ROUTE" | "RATE_LIMITED" | "UPSTREAM" | "BAD_INPUT";
export class SpotError extends Error { constructor(public code: SpotCode, msg: string, public status: number) { super(msg); } }
export const mainnetRpc = () => process.env.SOLANA_MAINNET_RPC || "https://api.mainnet-beta.solana.com";

// Current docs (developers.jup.ag/docs/swap): GET https://api.jup.ag/swap/v2/order; keyless works (0.5 rps), x-api-key lifts limits.
const JUP = "https://api.jup.ag/swap/v2/order";
const KEY = () => process.env.JUPITER_API_KEY || "";

const decCache = new Map<string, number>();
async function rpc(method: string, params: any[]): Promise<any> {
  const r = await fetch(mainnetRpc(), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(4000) });
  const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result;
}
export async function decimalsOf(mint: string): Promise<number> {
  if (mint === USDC_MAINNET) return 6;
  if (mint === WSOL) return 9;
  const hit = decCache.get(mint); if (hit != null) return hit;
  let d: number | null = null;
  try { const t = await getToken(mint); if (t && Number.isInteger(t.decimals)) d = t.decimals; } catch {}
  if (d == null) { try { const r = await rpc("getAccountInfo", [mint, { encoding: "jsonParsed" }]); const x = r?.value?.data?.parsed?.info?.decimals; if (Number.isInteger(x)) d = x; } catch {} }
  if (d == null) throw new SpotError("NO_ROUTE", "Token decimals could not be resolved (unknown token)", 404);
  decCache.set(mint, d); return d;
}
const toUnits = (ui: string, dec: number): string => {
  const [w, f = ""] = ui.split("."); const frac = (f + "0".repeat(dec)).slice(0, dec);
  return (BigInt(w || "0") * 10n ** BigInt(dec) + BigInt(frac || "0")).toString();
};
const fromUnits = (u: string, dec: number): number => Number(u) / 10 ** dec;

// Keyless tier is 0.5 rps: space upstream calls (only when no key); bail out rather than queue for long.
let nextSlot = 0;
async function throttle() {
  if (KEY()) return;
  const now = Date.now(); const wait = Math.max(0, nextSlot - now);
  if (wait > 7000) throw new SpotError("RATE_LIMITED", "Jupiter keyless rate limit (queue full). Retry shortly.", 429);
  nextSlot = Math.max(now, nextSlot) + 2100;
  if (wait) await new Promise((r) => setTimeout(r, wait));
}
async function jupFetch(url: string, attempt = 0): Promise<any> {
  await throttle();
  let r: Response;
  try { r = await fetch(url, { headers: KEY() ? { "x-api-key": KEY() } : {}, signal: AbortSignal.timeout(8000), cache: "no-store" }); }
  catch (e: any) { if (attempt < 1) return jupFetch(url, 1); throw new SpotError("UPSTREAM", `Jupiter request failed: ${e?.name === "TimeoutError" ? "timeout" : e?.message}`, 502); }
  if ((r.status === 429 || r.status >= 500) && attempt < 1) { await new Promise((x) => setTimeout(x, 1200)); return jupFetch(url, 1); }
  const j: any = await r.json().catch(() => ({}));
  if (r.status === 429) throw new SpotError("RATE_LIMITED", "Jupiter rate limit reached. Retry in a few seconds.", 429);
  if (r.status >= 500) throw new SpotError("UPSTREAM", `Jupiter upstream error (${r.status})`, 502);
  if (!r.ok || j.error || j.errorCode) {
    const m = String(j.error ?? j.errorMessage ?? "Jupiter error");
    if (/failed to get quotes|no route|could not find|not a valid token|not tradable|insufficient liquidity/i.test(m)) throw new SpotError("NO_ROUTE", "Jupiter has no route for this token/size", 404);
    throw new SpotError(r.status === 400 ? "BAD_INPUT" : "UPSTREAM", m, r.status === 400 ? 400 : 502);
  }
  return j;
}

export type SpotQuote = {
  inAmount: number; outAmount: number; minOut: number; otherAmountThreshold: number; priceImpactPct: number | null; slippageBps: number;
  inMint: string; outMint: string; inDecimals: number; outDecimals: number; side: "buy" | "sell"; quote: "USDC" | "SOL"; mint: string;
  rate: number | null; routes: { label: string; percent: number; inMint: string; outMint: string }[];
  fees: { label: string; amount: number | null; mint: string; bps?: number }[];
  router: string | null; contextSlot: number | null; fetchedAt: number; source: "jupiter"; network: "mainnet";
};
const cache = new Map<string, { t: number; v: SpotQuote }>(); const inflight = new Map<string, Promise<SpotQuote>>();

export function quote(mint: string, side: "buy" | "sell", qa: "USDC" | "SOL", amount: string, slippageBps: number): Promise<SpotQuote> {
  const key = [mint, side, qa, amount, slippageBps].join("|");
  const c = cache.get(key); if (c && Date.now() - c.t < 5000) return Promise.resolve(c.v);
  const f = inflight.get(key); if (f) return f;
  const p = (async () => {
    const qMint = qa === "USDC" ? USDC_MAINNET : WSOL;
    if (mint === qMint) throw new SpotError("BAD_INPUT", "Token and quote asset are the same", 400);
    const [tDec, qDec] = [await decimalsOf(mint), qa === "USDC" ? 6 : 9];
    const inMint = side === "buy" ? qMint : mint, outMint = side === "buy" ? mint : qMint;
    const inDec = side === "buy" ? qDec : tDec, outDec = side === "buy" ? tDec : qDec;
    const raw = toUnits(amount, inDec); if (BigInt(raw) <= 0n) throw new SpotError("BAD_INPUT", "Amount must be greater than zero", 400);
    const j = await jupFetch(`${JUP}?inputMint=${inMint}&outputMint=${outMint}&amount=${raw}&slippageBps=${slippageBps}`);
    const inA = fromUnits(j.inAmount, inDec), outA = fromUnits(j.outAmount, outDec);
    const impact = j.priceImpact != null ? Math.abs(Number(j.priceImpact)) : j.priceImpactPct != null ? Math.abs(Number(j.priceImpactPct)) * 100 : null;
    const fees: SpotQuote["fees"] = [];
    const pf = j.platformFee ?? (j.feeBps ? { feeBps: j.feeBps, feeMint: j.feeMint } : null);
    if (pf?.feeBps) { const m = pf.feeMint ?? inMint; const d = m === inMint ? inDec : m === outMint ? outDec : null; fees.push({ label: `Jupiter fee (${pf.feeBps} bps)`, bps: Number(pf.feeBps), mint: m, amount: d == null ? null : (fromUnits(m === inMint ? j.inAmount : j.outAmount, d) * Number(pf.feeBps)) / 10000 }); }
    if (j.signatureFeeLamports) fees.push({ label: "Network signature fee", amount: Number(j.signatureFeeLamports) / 1e9, mint: WSOL });
    if (j.prioritizationFeeLamports) fees.push({ label: "Priority fee", amount: Number(j.prioritizationFeeLamports) / 1e9, mint: WSOL });
    const v: SpotQuote = {
      inAmount: inA, outAmount: outA, minOut: fromUnits(j.otherAmountThreshold ?? j.outAmount, outDec), otherAmountThreshold: fromUnits(j.otherAmountThreshold ?? j.outAmount, outDec),
      priceImpactPct: impact, slippageBps: Number(j.slippageBps ?? slippageBps), inMint, outMint, inDecimals: inDec, outDecimals: outDec, side, quote: qa, mint,
      rate: inA > 0 && outA > 0 ? (side === "buy" ? inA / outA : outA / inA) : null, // quote asset per token
      routes: (j.routePlan ?? []).map((r: any) => ({ label: r.swapInfo?.label ?? "Unknown", percent: Number(r.percent ?? (r.bps ?? 0) / 100), inMint: r.swapInfo?.inputMint, outMint: r.swapInfo?.outputMint })),
      fees, router: j.router ?? null, contextSlot: j.contextSlot ?? null, fetchedAt: Date.now(), source: "jupiter", network: "mainnet",
    };
    cache.set(key, { t: Date.now(), v: v }); if (cache.size > 200) cache.delete(cache.keys().next().value as string);
    return v;
  })().finally(() => inflight.delete(key));
  inflight.set(key, p); return p;
}
