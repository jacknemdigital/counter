"use client";
// Dependency-free SVG candlestick chart. Renders identically in Safari, Chrome and Firefox.
// Data: real CoinGecko on-chain OHLCV via /api/ohlcv (never synthesized).
import { useEffect, useMemo, useRef, useState } from "react";

const TFS = ["15m", "1h", "4h", "1d"];
const UP = "#1FCB8B", DOWN = "#F2555A", GRID = "#161616", AXIS = "#9A9A9A";
const AXIS_W = 72, TIME_H = 22, PAD_T = 12;

type Candle = { t: number; o: number; h: number; l: number; c: number };
// Client cache of validated candles per mint|tf: switching back is instant; a refresh replaces it only with valid data.
const CACHE = new Map<string, { candles: Candle[]; at: number }>();
const FRESH_MS: Record<string, number> = { "15m": 60_000, "1h": 120_000, "4h": 300_000, "1d": 600_000 };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Fetch with bounded retries for transient failures (network, 429, 5xx). Never fabricates data. */
async function fetchCandles(mint: string, tf: string, signal: AbortSignal): Promise<Candle[]> {
  let last = "";
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(attempt === 1 ? 1_000 : 3_000);
    if (signal.aborted) throw new DOMException("aborted", "AbortError");
    try {
      const r = await fetch(`/api/ohlcv?mint=${mint}&tf=${tf}`, { signal });
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        const byT = new Map<number, Candle>();
        for (const k of j.candles ?? []) if ([k.t, k.o, k.h, k.l, k.c].every((x: any) => Number.isFinite(x) && x > 0)) byT.set(Math.floor(k.t), { t: Math.floor(k.t), o: k.o, h: k.h, l: k.l, c: k.c });
        return [...byT.values()].sort((a, b) => a.t - b.t);
      }
      last = j.error || `HTTP ${r.status}`;
      if (r.status < 500 && r.status !== 429) break; // not transient
    } catch (e: any) {
      if (e?.name === "AbortError") throw e;
      last = e?.message || "network error";
    }
  }
  throw new Error(last || "unavailable");
}

const fmtP = (p: number, digits: number) => p.toFixed(digits);
const priceDigits = (p: number) => Math.min(10, Math.max(2, Math.ceil(-Math.log10(p)) + 3));
const fmtTime = (t: number, tf: string) => {
  const d = new Date(t * 1000);
  if (tf === "1d") return d.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const hm = d.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", hour12: false });
  return d.getHours() === 0 && d.getMinutes() === 0 ? d.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : hm;
};

export default function Chart({ mint, refPrice }: { mint: string; refPrice: number | null }) {
  const wrap = useRef<HTMLDivElement>(null);
  const reqId = useRef(0);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [tf, setTf] = useState("1h");
  const [candles, setCandles] = useState<Candle[]>([]);
  const [state, setState] = useState<"loading" | "ok" | "empty" | "error">("loading");
  const [err, setErr] = useState("");
  const [retryTick, setRetryTick] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  const [visibleN, setVisibleN] = useState(120); // zoom: number of candles shown (mouse wheel)

  // measure the container (ResizeObserver works in all modern browsers)
  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const key = `${mint}|${tf}`;
    const id = ++reqId.current;
    const ctl = new AbortController();
    const hit = CACHE.get(key);
    if (hit && hit.candles.length) { setCandles(hit.candles); setState("ok"); }
    else { setCandles([]); setState("loading"); }
    setHover(null);
    const load = (background: boolean) => fetchCandles(mint, tf, ctl.signal).then((cs) => {
      if (id !== reqId.current) return; // a newer token/interval took over: ignore this late response
      if (!cs.length) {
        if (!background || !CACHE.get(key)?.candles.length) { setCandles([]); setState("empty"); }
        return;
      }
      CACHE.set(key, { candles: cs, at: Date.now() });
      setCandles(cs); setState("ok");
    }).catch((e) => {
      if (e?.name === "AbortError" || id !== reqId.current) return;
      if (background && CACHE.get(key)?.candles.length) return; // keep the last valid chart on a failed refresh
      setErr(String(e?.message || e)); setState("error");
    });
    if (!hit || Date.now() - hit.at > (FRESH_MS[tf] ?? 120_000)) load(!!hit?.candles.length);
    const timer = setInterval(() => { if (document.visibilityState === "visible") load(true); }, Math.max(60_000, FRESH_MS[tf] ?? 120_000));
    return () => { ctl.abort(); clearInterval(timer); };
  }, [mint, tf, retryTick]);

  // bounded automatic recovery from transient upstream failures: 3 tries, 10s apart
  const autoRetries = useRef(0);
  useEffect(() => { autoRetries.current = 0; }, [mint, tf]);
  useEffect(() => {
    if (state !== "error" || autoRetries.current >= 3) return;
    const t = setTimeout(() => { autoRetries.current += 1; setRetryTick((n) => n + 1); }, 10_000);
    return () => clearTimeout(t);
  }, [state, retryTick]);

  const view = useMemo(() => {
    const plotW = Math.max(0, size.w - AXIS_W), plotH = Math.max(0, size.h - TIME_H - PAD_T);
    if (!candles.length || plotW < 50 || plotH < 50) return null;
    const maxFit = Math.max(20, Math.floor(plotW / 3));
    const n = Math.min(candles.length, visibleN, maxFit);
    const cs = candles.slice(-n);
    let lo = Infinity, hi = -Infinity;
    for (const k of cs) { if (k.l < lo) lo = k.l; if (k.h > hi) hi = k.h; }
    if (refPrice && refPrice > lo * 0.7 && refPrice < hi * 1.3) { lo = Math.min(lo, refPrice); hi = Math.max(hi, refPrice); }
    const pad = (hi - lo) * 0.06 || hi * 0.01;
    lo -= pad; hi += pad;
    const step = plotW / n;
    const bodyW = Math.max(1, Math.min(14, step * 0.68));
    const y = (p: number) => PAD_T + (hi - p) / (hi - lo) * plotH;
    const digits = priceDigits(cs[cs.length - 1].c);
    const ticks = Array.from({ length: 6 }, (_, i) => lo + (hi - lo) * (i + 0.5) / 6);
    const timeEvery = Math.max(1, Math.round(n / Math.max(2, Math.floor(plotW / 110))));
    return { cs, n, step, bodyW, y, digits, ticks, timeEvery, plotW, plotH, lo, hi };
  }, [candles, size, visibleN, refPrice]);

  const onMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!view) return;
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const i = Math.floor(x / view.step);
    setHover(i >= 0 && i < view.n && x <= view.plotW ? i : null);
  };
  const onWheel = (e: React.WheelEvent) => {
    if (!candles.length) return;
    setVisibleN((v) => Math.max(20, Math.min(candles.length, Math.round(v * (e.deltaY > 0 ? 1.15 : 0.87)))));
  };

  const hk = view && hover != null ? view.cs[hover] : null;
  const lastK = view ? view.cs[view.cs.length - 1] : null;

  return (
    <div className="chartcol">
      <div className="chartbar">
        <div className="seg" role="group" aria-label="Timeframe">{TFS.map((t) => <button key={t} className={tf === t ? "on" : ""} onClick={() => setTf(t)}>{t}</button>)}</div>
        <span className="grow" />
        <span className="muted small">Spot (deepest DEX pool) · CoinGecko. Counter fills at the on-chain reference price.</span>
      </div>
      <div ref={wrap} style={{ position: "relative", flex: 1, minHeight: 480 }} onWheel={onWheel}>
        {state === "ok" && view && (
          <svg width={size.w} height={size.h} style={{ position: "absolute", inset: 0, display: "block" }} onMouseMove={onMove} onMouseLeave={() => setHover(null)} role="img" aria-label="Candlestick chart">
            {view.ticks.map((p, i) => (
              <g key={i}>
                <line x1={0} x2={view.plotW} y1={view.y(p)} y2={view.y(p)} stroke={GRID} />
                <text x={view.plotW + 8} y={view.y(p) + 4} fill={AXIS} fontSize={11} style={{ fontVariantNumeric: "tabular-nums" }}>{fmtP(p, view.digits)}</text>
              </g>
            ))}
            {view.cs.map((k, i) => i % view.timeEvery === 0 && i * view.step + view.step / 2 > 28 && i * view.step + view.step / 2 < view.plotW - 28 && (
              <text key={"t" + k.t} x={i * view.step + view.step / 2} y={size.h - 6} fill={AXIS} fontSize={11} textAnchor="middle">{fmtTime(k.t, tf)}</text>
            ))}
            <line x1={view.plotW} x2={view.plotW} y1={0} y2={size.h - TIME_H} stroke="#222222" />
            <line x1={0} x2={view.plotW} y1={size.h - TIME_H} y2={size.h - TIME_H} stroke="#222222" />
            {view.cs.map((k, i) => {
              const cx = i * view.step + view.step / 2, col = k.c >= k.o ? UP : DOWN;
              const yo = view.y(k.o), yc = view.y(k.c);
              return (
                <g key={k.t}>
                  <line x1={cx} x2={cx} y1={view.y(k.h)} y2={view.y(k.l)} stroke={col} strokeWidth={1} />
                  <rect x={cx - view.bodyW / 2} y={Math.min(yo, yc)} width={view.bodyW} height={Math.max(1, Math.abs(yc - yo))} fill={col} />
                </g>
              );
            })}
            {refPrice && refPrice > view.lo && refPrice < view.hi ? (
              <g>
                <line x1={0} x2={view.plotW} y1={view.y(refPrice)} y2={view.y(refPrice)} stroke={AXIS} strokeDasharray="4 4" />
                <rect x={view.plotW + 1} y={view.y(refPrice) - 9} width={AXIS_W - 2} height={18} fill="#333333" />
                <text x={view.plotW + 6} y={view.y(refPrice) + 4} fill="#FFFFFF" fontSize={11}>{fmtP(refPrice, view.digits)}</text>
                <text x={view.plotW - 6} y={view.y(refPrice) - 6} fill={AXIS} fontSize={10} textAnchor="end">On-chain ref</text>
              </g>
            ) : null}
            {lastK && (
              <g>
                <line x1={0} x2={view.plotW} y1={view.y(lastK.c)} y2={view.y(lastK.c)} stroke={lastK.c >= lastK.o ? UP : DOWN} strokeDasharray="2 3" opacity={0.6} />
                <rect x={view.plotW + 1} y={view.y(lastK.c) - 9} width={AXIS_W - 2} height={18} fill={lastK.c >= lastK.o ? UP : DOWN} />
                <text x={view.plotW + 6} y={view.y(lastK.c) + 4} fill="#0A0A0A" fontSize={11} fontWeight={600}>{fmtP(lastK.c, view.digits)}</text>
              </g>
            )}
            {hk && hover != null && <line x1={hover * view.step + view.step / 2} x2={hover * view.step + view.step / 2} y1={0} y2={size.h - TIME_H} stroke="#444444" strokeDasharray="3 3" />}
          </svg>
        )}
        {state === "ok" && view && lastK && (
          <div className="small" style={{ position: "absolute", left: 10, top: 6, color: AXIS, pointerEvents: "none", fontVariantNumeric: "tabular-nums" }}>
            {(() => { const k = hk ?? lastK; const col = k.c >= k.o ? UP : DOWN; return <>
              {hk ? new Date(k.t * 1000).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hour12: false }) + "  " : ""}
              O <span style={{ color: col }}>{fmtP(k.o, view.digits)}</span>{"  "}H <span style={{ color: col }}>{fmtP(k.h, view.digits)}</span>{"  "}L <span style={{ color: col }}>{fmtP(k.l, view.digits)}</span>{"  "}C <span style={{ color: col }}>{fmtP(k.c, view.digits)}</span>
            </>; })()}
          </div>
        )}
        {state !== "ok" && <div className="empty" style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
          {state === "loading" ? "Loading candles…"
            : state === "empty" ? "No price history on CoinGecko for this token's pools yet."
            : <span>Could not load candles: {err} <button className="btn sm" style={{ marginLeft: 8 }} onClick={() => { CACHE.delete(`${mint}|${tf}`); setRetryTick((n) => n + 1); }}>Retry</button></span>}</div>}
      </div>
    </div>
  );
}
