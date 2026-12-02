"use client";
// Spot mode: READ-ONLY Jupiter (Solana MAINNET) quotes and a transaction preview. No swap is built, signed or sent.
import { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "./ui";

export type SpotQ = {
  inAmount: number; outAmount: number; minOut: number; priceImpactPct: number | null; slippageBps: number; side: "buy" | "sell"; quote: "USDC" | "SOL";
  rate: number | null; routes: { label: string; percent: number; inMint: string; outMint: string }[];
  fees: { label: string; amount: number | null; mint: string }[]; router: string | null; contextSlot: number | null; fetchedAt: number;
};
export type SpotErr = { error: string; code: "NO_ROUTE" | "RATE_LIMITED" | "UPSTREAM" | "BAD_INPUT" };
const REFRESH_MS = 10_000;
const staleMs = () => { try { const s = Number(new URLSearchParams(window.location.search).get("staleSec")); if (s > 0) return s * 1000; } catch {} return 30_000; };
export const fa = (n: number | null | undefined, max = 6) => n == null || !isFinite(n) ? "—" : n === 0 ? "0" : n >= 1000 ? n.toLocaleString(undefined, { maximumFractionDigits: 2 }) : n >= 1 ? n.toLocaleString(undefined, { maximumFractionDigits: 4 }) : Number(n.toPrecision(Math.min(max, 5))).toString();

export type Spot = ReturnType<typeof useSpot>;
/** Quote state for a token. `enabled` gates network calls (spot mode visible). */
export function useSpot(mint: string, enabled: boolean, sym: string) {
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [qa, setQa] = useState<"USDC" | "SOL">("USDC");
  const [amount, setAmount] = useState("100");
  const [slip, setSlip] = useState(100);
  const [q, setQ] = useState<(SpotQ & { key: string }) | null>(null);
  const [err, setErr] = useState<(SpotErr & { key: string }) | null>(null);
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const [deb, setDeb] = useState(amount);
  useEffect(() => { const t = setTimeout(() => setDeb(amount.trim()), 450); return () => clearTimeout(t); }, [amount]);
  useEffect(() => { setSide("buy"); setAmount(qa === "SOL" ? "1" : "100"); setQ(null); setErr(null); }, [mint]); // eslint-disable-line
  const key = [mint, side, qa, deb, slip].join("|");
  const valid = /^\d{1,12}(\.\d{1,12})?$/.test(deb) && Number(deb) > 0;
  const abort = useRef<AbortController | null>(null);
  const go = useCallback(async (k: string) => {
    abort.current?.abort(); const ac = new AbortController(); abort.current = ac; setLoading(true);
    try {
      const r = await fetch(`/api/spot/quote?mint=${mint}&side=${side}&quote=${qa}&amount=${deb}&slippageBps=${slip}`, { signal: ac.signal });
      const j = await r.json().catch(() => ({ error: "Bad response", code: "UPSTREAM" }));
      if (ac.signal.aborted) return;
      if (!r.ok) { setErr({ ...j, key: k }); setQ((p) => (p?.key === k ? p : null)); } else { setQ({ ...j, key: k }); setErr(null); }
    } catch (e: any) { if (e?.name !== "AbortError") setErr({ error: "Network error", code: "UPSTREAM", key: k }); }
    finally { if (!ac.signal.aborted) setLoading(false); }
  }, [mint, side, qa, deb, slip]);
  useEffect(() => {
    if (!enabled || !valid) { abort.current?.abort(); setLoading(false); return; }
    setErr((e) => (e && e.key !== key ? null : e));
    go(key);
    const t = setInterval(() => { if (document.visibilityState === "visible") go(key); }, REFRESH_MS);
    return () => { clearInterval(t); abort.current?.abort(); };
  }, [enabled, valid, key, go]);
  useEffect(() => { if (!enabled) return; const t = setInterval(() => setTick((x) => x + 1), 1000); return () => clearInterval(t); }, [enabled]);
  const cur = q?.key === key ? q : null; const curErr = err?.key === key ? err : null;
  const ageMs = cur ? Date.now() - cur.fetchedAt : 0; void tick;
  return { side, setSide: (s: "buy" | "sell") => { setSide(s); setAmount(s === "buy" ? (qa === "SOL" ? "1" : "100") : ""); }, qa, setQa: (a: "USDC" | "SOL") => { setQa(a); if (side === "buy") setAmount(a === "SOL" ? "1" : "100"); },
    amount, setAmount, slip, setSlip, q: cur, err: curErr, loading, valid, ageMs, stale: !!cur && ageMs > staleMs(), refresh: () => go(key), sym, mint };
}

const impactCls = (p: number | null) => (p == null ? "" : p > 5 ? "short" : p > 1 ? "amber" : "");
const mintLabel = (m: string, s: Spot) => (m === s.mint ? s.sym || "token" : m.startsWith("EPjF") ? "USDC" : m.startsWith("So111") ? "SOL" : m.slice(0, 4));

export function SpotBook({ s }: { s: Spot }) {
  const q = s.q;
  return (
    <div className="book">
      <div className="panel-h" style={{ color: "var(--text)" }}>Spot routes · Jupiter (mainnet)</div>
      <div className="notice warn" style={{ margin: 8 }}>Mainnet quote, not a Counter market. Counter derivatives run on devnet with test-USDC.</div>
      {!q && <div className="muted small" style={{ padding: "6px 12px" }}>{s.err ? "No route data available for this quote." : s.loading ? "Fetching routes…" : "Enter an amount to see routes."}</div>}
      {q && <>
        <div className="hd"><span>Venue</span><span className="right">Share</span><span className="right">Pair</span></div>
        {q.routes.map((r, i) => <div key={i} style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", padding: "3px 12px", fontSize: 12 }}>
          <span>{r.label}</span><span className="right num" style={{ textAlign: "right" }}>{r.percent.toFixed(1)}%</span><span className="right muted" style={{ textAlign: "right" }}>{mintLabel(r.inMint, s)}→{mintLabel(r.outMint, s)}</span></div>)}
        {!q.routes.length && <div className="muted small" style={{ padding: "2px 12px" }}>No route breakdown returned.</div>}
        <div className="subtle-h" style={{ borderTop: "1px solid var(--border)", marginTop: 8 }}>Quote details</div>
        <div style={{ padding: "0 12px 10px" }}>
          <div className="kv"><span>Router</span><span>{q.router ?? "—"}</span></div>
          <div className="kv"><span>Pay</span><span className="num">{fa(q.inAmount)} {q.side === "buy" ? q.quote : s.sym}</span></div>
          <div className="kv"><span>Expected</span><span className="num">{fa(q.outAmount)} {q.side === "buy" ? s.sym : q.quote}</span></div>
          <div className="kv"><span>Price impact</span><span className={`num ${impactCls(q.priceImpactPct)}`}>{q.priceImpactPct == null ? "—" : q.priceImpactPct.toFixed(3) + "%"}</span></div>
          <div className="kv"><span>Slot</span><span className="num">{q.contextSlot ?? "n/a"}</span></div>
          <div className="kv"><span>Source</span><span>Jupiter · mainnet</span></div>
        </div>
      </>}
    </div>
  );
}

export function SpotPanel({ s }: { s: Spot }) {
  const [custom, setCustom] = useState(""); const [prev, setPrev] = useState(false);
  const q = s.q; const buy = s.side === "buy";
  const payAsset = buy ? s.qa : s.sym || "token", recvAsset = buy ? s.sym || "token" : s.qa;
  const presets = [50, 100, 300]; const isPreset = presets.includes(s.slip);
  const ageS = Math.floor(s.ageMs / 1000);
  const msg = s.err?.code === "NO_ROUTE" ? "Jupiter has no route for this token/size." : s.err?.code === "RATE_LIMITED" ? "Rate limited by Jupiter. Wait a few seconds and retry." : s.err?.code === "BAD_INPUT" ? s.err.error : s.err ? `Upstream error: ${s.err.error}` : null;
  return (
    <div className="panel-b">
      <div className="sidetog"><button className={`long ${buy ? "on" : ""}`} onClick={() => s.setSide("buy")}>Buy</button><button className={`short ${!buy ? "on" : ""}`} onClick={() => s.setSide("sell")}>Sell</button></div>
      <div className="notice" style={{ marginTop: 10 }}>Spot · Solana <b>Mainnet</b> · read-only Jupiter quote. Separate from Devnet test-USDC.</div>
      <div className="field"><label htmlFor="spotamt">You {buy ? "pay" : "sell"} ({payAsset})</label>
        <div className="inwrap"><input id="spotamt" inputMode="decimal" value={s.amount} onChange={(e) => s.setAmount(e.target.value)} placeholder="0.00" /></div></div>
      <div className="row" style={{ marginTop: 8, justifyContent: "space-between" }}>
        <span className="small muted">{buy ? "Pay with" : "Receive"}</span>
        <div className="seg">{(["USDC", "SOL"] as const).map((a) => <button key={a} className={s.qa === a ? "on" : ""} onClick={() => s.setQa(a)}>{a}</button>)}</div></div>
      <div className="row" style={{ marginTop: 8, justifyContent: "space-between" }}>
        <span className="small muted">Slippage</span>
        <div className="seg">{presets.map((p) => <button key={p} className={s.slip === p ? "on" : ""} onClick={() => { setCustom(""); s.setSlip(p); }}>{p / 100}%</button>)}
          <input aria-label="Custom slippage %" placeholder="custom" value={custom} style={{ width: 56, height: 24, fontSize: 11, padding: "0 6px", marginLeft: 4, borderColor: !isPreset && custom ? "var(--text-2)" : undefined }}
            onChange={(e) => { setCustom(e.target.value); const v = Number(e.target.value); if (v >= 0.01 && v <= 50) s.setSlip(Math.round(v * 100)); }} /></div></div>
      <div className="stack" style={{ marginTop: 12, minHeight: 120 }}>
        {!s.valid && <div className="muted small">{s.amount.trim() ? "Invalid amount." : "Enter an amount."}</div>}
        {s.valid && s.loading && !q && !msg && <div className="muted small">Fetching quote…</div>}
        {s.valid && msg && <div className={`notice ${s.err?.code === "NO_ROUTE" ? "warn" : "err"}`}>{msg}{s.err?.code !== "NO_ROUTE" && s.err?.code !== "BAD_INPUT" && <button className="btn sm" style={{ marginLeft: 8 }} onClick={s.refresh}>Retry</button>}</div>}
        {s.valid && q && <div>
          <div className="kv"><span>You receive (est.)</span><span className="num"><b>{fa(q.outAmount)}</b> {recvAsset}</span></div>
          <div className="kv"><span>Min received ({(q.slippageBps / 100).toFixed(2)}% slippage)</span><span className="num">{fa(q.minOut)} {recvAsset}</span></div>
          <div className="kv"><span>Rate</span><span className="num">{fa(q.rate)} {q.quote}/{s.sym || "token"}</span></div>
          <div className="kv"><span>Price impact</span><span className={`num ${impactCls(q.priceImpactPct)}`}>{q.priceImpactPct == null ? "—" : q.priceImpactPct.toFixed(3) + "%"}{(q.priceImpactPct ?? 0) > 5 ? " · very high" : (q.priceImpactPct ?? 0) > 1 ? " · high" : ""}</span></div>
          <div className="kv"><span>Fees</span><span className="num">{q.fees.length ? q.fees.map((f) => `${f.label}${f.amount != null ? ` ~${fa(f.amount)} ${mintLabel(f.mint, s)}` : ""}`).join(" · ") : "none reported"}</span></div>
          <div className="kv"><span>Route</span><span>{q.routes.map((r) => `${r.label} ${r.percent.toFixed(0)}%`).join(" · ") || "—"}</span></div>
          <div className="kv"><span>Quote age</span><span className={s.stale ? "amber" : "t2"}>{s.loading ? "refreshing…" : `updated ${ageS}s ago`}{s.stale ? " · stale" : ""}</span></div>
        </div>}
        {s.valid && s.stale && <div className="notice warn">Quote is stale. <button className="btn sm" style={{ marginLeft: 6 }} onClick={s.refresh}>Refresh</button></div>}
      </div>
      <button className="btn block" style={{ marginTop: 10 }} disabled={!q || s.stale || !s.valid} onClick={() => setPrev(true)}>Preview transaction</button>
      <div className="muted small" style={{ marginTop: 6 }}>Preview only — mainnet execution is not enabled on Counter. Quotes are indicative, not executed trades.</div>
      {prev && q && <Dialog title="Transaction preview (not executed)" onClose={() => setPrev(false)}>
        <div className="stack">
          <div className="notice warn">Preview only — mainnet execution is not enabled on Counter. Nothing was built, signed or sent.</div>
          <div className="kv"><span>Network</span><span>Solana mainnet</span></div>
          <div className="kv"><span>You pay</span><span className="num">{fa(q.inAmount)} {payAsset}</span></div>
          <div className="kv"><span>You receive (est.)</span><span className="num">{fa(q.outAmount)} {recvAsset}</span></div>
          <div className="kv"><span>Min received</span><span className="num">{fa(q.minOut)} {recvAsset}</span></div>
          <div className="kv"><span>Slippage</span><span className="num">{(q.slippageBps / 100).toFixed(2)}%</span></div>
          <div className="kv"><span>Price impact</span><span className={`num ${impactCls(q.priceImpactPct)}`}>{q.priceImpactPct == null ? "—" : q.priceImpactPct.toFixed(3) + "%"}</span></div>
          <div className="kv"><span>Fees</span><span className="num">{q.fees.length ? q.fees.map((f) => f.label).join(", ") : "none reported"}</span></div>
          <div className="kv"><span>Route</span><span>{q.routes.map((r) => `${r.label} ${r.percent.toFixed(0)}%`).join(" · ")}</span></div>
          <div className="kv"><span>Source</span><span>Jupiter · {new Date(q.fetchedAt).toLocaleTimeString()}</span></div>
          <button className="btn block" disabled>Execution disabled</button>
        </div>
      </Dialog>}
    </div>
  );
}
