"use client";
import { useEffect, useRef, useState } from "react";
import { createChart, CandlestickSeries, ColorType, IChartApi, ISeriesApi, UTCTimestamp, IPriceLine } from "lightweight-charts";

const TFS = ["15m", "1h", "4h", "1d"];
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
        // defensive client-side validation: finite, positive, unique, ascending times (lightweight-charts throws otherwise)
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

export default function Chart({ mint, refPrice }: { mint: string; refPrice: number | null }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const line = useRef<IPriceLine | null>(null);
  const shownKey = useRef<string>(""); // which mint|tf the series currently displays
  const reqId = useRef(0);
  const [ready, setReady] = useState(false);
  const [tf, setTf] = useState("1h");
  const [state, setState] = useState<"loading" | "ok" | "empty" | "error">("loading");
  const [err, setErr] = useState("");
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    if (!box.current) return;
    const c = createChart(box.current, {
      layout: { background: { type: ColorType.Solid, color: "#0A0A0A" }, textColor: "#9A9A9A", fontFamily: "Inter, system-ui, sans-serif", fontSize: 11 },
      grid: { vertLines: { color: "#161616" }, horzLines: { color: "#161616" } },
      rightPriceScale: { borderColor: "#222222" }, timeScale: { borderColor: "#222222", timeVisible: true },
      autoSize: true, // lightweight-charts' own ResizeObserver tracks the absolutely positioned container
    });
    series.current = c.addSeries(CandlestickSeries, {
      upColor: "#1FCB8B", downColor: "#F2555A", borderUpColor: "#1FCB8B", borderDownColor: "#F2555A", wickUpColor: "#1FCB8B", wickDownColor: "#F2555A",
      priceFormat: { type: "price", precision: 8, minMove: 0.00000001 },
    });
    chart.current = c;
    setReady(true);
    return () => { setReady(false); c.remove(); chart.current = null; series.current = null; line.current = null; shownKey.current = ""; };
  }, []);

  /** Put candles on the chart. Returns false if the library rejected them. */
  const show = (key: string, candles: Candle[], fit: boolean) => {
    const s = series.current; if (!s) return false;
    try {
      s.setData(candles.map((k) => ({ time: k.t as UTCTimestamp, open: k.o, high: k.h, low: k.l, close: k.c })));
      const last = candles[candles.length - 1].c; // ~4 significant digits on the price axis regardless of magnitude
      const precision = Math.min(10, Math.max(2, Math.ceil(-Math.log10(last)) + 3));
      s.applyOptions({ priceFormat: { type: "price", precision, minMove: Math.pow(10, -precision) } });
      if (fit) chart.current?.timeScale().fitContent();
      shownKey.current = key;
      return true;
    } catch (e: any) { setErr(e?.message || "invalid candle data"); setState("error"); return false; }
  };

  useEffect(() => {
    if (!ready) return;
    const key = `${mint}|${tf}`;
    const id = ++reqId.current;
    const ctl = new AbortController();
    const hit = CACHE.get(key);
    const switching = shownKey.current !== key;
    if (hit && hit.candles.length) {
      if (switching) show(key, hit.candles, true);
      setState("ok");
    } else if (switching) {
      try { series.current?.setData([]); } catch {}
      shownKey.current = "";
      setState("loading");
    }
    const load = (background: boolean) => fetchCandles(mint, tf, ctl.signal).then((candles) => {
      if (id !== reqId.current) return; // a newer token/interval took over: ignore this late response
      if (!candles.length) {
        if (!background || !CACHE.get(key)?.candles.length) { try { series.current?.setData([]); } catch {} shownKey.current = ""; setState("empty"); }
        return;
      }
      CACHE.set(key, { candles, at: Date.now() });
      if (show(key, candles, shownKey.current !== key)) setState("ok");
    }).catch((e) => {
      if (e?.name === "AbortError" || id !== reqId.current) return;
      if (background && CACHE.get(key)?.candles.length) return; // keep the last valid chart on a failed refresh
      setErr(String(e?.message || e)); setState("error");
    });
    if (!hit || Date.now() - hit.at > (FRESH_MS[tf] ?? 120_000)) load(!!hit?.candles.length);
    // background refresh for the same token+interval; preserves the current chart (and zoom) on failure
    const timer = setInterval(() => { if (document.visibilityState === "visible") load(true); }, Math.max(60_000, FRESH_MS[tf] ?? 120_000));
    return () => { ctl.abort(); clearInterval(timer); };
  }, [mint, tf, ready, retryTick]);

  // bounded automatic recovery from transient upstream failures (e.g. CoinGecko rate limits): 3 tries, 10s apart
  const autoRetries = useRef(0);
  useEffect(() => { autoRetries.current = 0; }, [mint, tf]);
  useEffect(() => {
    if (state !== "error" || autoRetries.current >= 3) return;
    const t = setTimeout(() => { autoRetries.current += 1; setRetryTick((n) => n + 1); }, 10_000);
    return () => clearTimeout(t);
  }, [state, retryTick]);

  useEffect(() => {
    const s = series.current; if (!s) return;
    if (line.current) { try { s.removePriceLine(line.current); } catch {} line.current = null; }
    if (refPrice) line.current = s.createPriceLine({ price: refPrice, color: "#9A9A9A", lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "On-chain ref" });
  }, [refPrice, state, ready]);

  return (
    <div className="chartcol">
      <div className="chartbar">
        <div className="seg" role="group" aria-label="Timeframe">{TFS.map((t) => <button key={t} className={tf === t ? "on" : ""} onClick={() => setTf(t)}>{t}</button>)}</div>
        <span className="grow" />
        <span className="muted small">Spot (deepest DEX pool) · CoinGecko. Counter fills at the on-chain reference price.</span>
      </div>
      <div style={{ position: "relative", flex: 1, minHeight: 480 }}>
        <div ref={box} style={{ position: "absolute", inset: 0 }} />
        {state !== "ok" && <div className="empty" style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
          {state === "loading" ? "Loading candles…"
            : state === "empty" ? "No price history on CoinGecko for this token's pools yet."
            : <span>Could not load candles: {err} <button className="btn sm" style={{ marginLeft: 8 }} onClick={() => { CACHE.delete(`${mint}|${tf}`); setRetryTick((n) => n + 1); }}>Retry</button></span>}</div>}
      </div>
    </div>
  );
}
