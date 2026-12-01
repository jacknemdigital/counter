"use client";
import { useEffect, useRef, useState } from "react";
import { createChart, CandlestickSeries, ColorType, IChartApi, ISeriesApi, UTCTimestamp, IPriceLine } from "lightweight-charts";

const TFS = ["15m", "1h", "4h", "1d"];
export default function Chart({ mint, refPrice }: { mint: string; refPrice: number | null }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<"Candlestick"> | null>(null);
  const line = useRef<IPriceLine | null>(null);
  const [tf, setTf] = useState("1h");
  const [state, setState] = useState<"loading" | "ok" | "empty" | "error">("loading");
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!box.current) return;
    const c = createChart(box.current, {
      layout: { background: { type: ColorType.Solid, color: "#11161C" }, textColor: "#929BA7", fontFamily: "Inter, system-ui, sans-serif", fontSize: 11 },
      grid: { vertLines: { color: "#1b222a" }, horzLines: { color: "#1b222a" } },
      rightPriceScale: { borderColor: "#252C35" }, timeScale: { borderColor: "#252C35", timeVisible: true },
      autoSize: true,
    });
    series.current = c.addSeries(CandlestickSeries, {
      upColor: "#20C997", downColor: "#F05D68", borderUpColor: "#20C997", borderDownColor: "#F05D68", wickUpColor: "#20C997", wickDownColor: "#F05D68",
      priceFormat: { type: "price", precision: 8, minMove: 0.00000001 },
    });
    chart.current = c;
    return () => { c.remove(); chart.current = null; series.current = null; line.current = null; };
  }, []);

  useEffect(() => {
    let dead = false;
    setState("loading");
    fetch(`/api/ohlcv?mint=${mint}&tf=${tf}`).then((r) => r.json().then((j) => ({ ok: r.ok, j }))).then(({ ok, j }) => {
      if (dead) return;
      if (!ok) { setErr(j.error || "error"); setState("error"); return; }
      if (!j.candles?.length) { series.current?.setData([]); setState("empty"); return; }
      series.current?.setData(j.candles.map((k: any) => ({ time: k.t as UTCTimestamp, open: k.o, high: k.h, low: k.l, close: k.c })));
      { // ~4 significant digits on the price axis regardless of magnitude
        const last = j.candles[j.candles.length - 1].c;
        const precision = Math.min(10, Math.max(2, Math.ceil(-Math.log10(last)) + 3));
        series.current?.applyOptions({ priceFormat: { type: "price", precision, minMove: Math.pow(10, -precision) } });
      }
      chart.current?.timeScale().fitContent();
      setState("ok");
    }).catch((e) => { if (!dead) { setErr(e.message); setState("error"); } });
    return () => { dead = true; };
  }, [mint, tf]);

  useEffect(() => {
    const s = series.current; if (!s) return;
    if (line.current) { s.removePriceLine(line.current); line.current = null; }
    if (refPrice) line.current = s.createPriceLine({ price: refPrice, color: "#6E9EFF", lineWidth: 1, lineStyle: 2, axisLabelVisible: true, title: "On-chain ref" });
  }, [refPrice, state]);

  return (
    <div className="panel">
      <div className="panel-h"><span className="grow">Price chart</span>
        <div className="seg">{TFS.map((t) => <button key={t} className={tf === t ? "on" : ""} onClick={() => setTf(t)}>{t}</button>)}</div></div>
      <div style={{ position: "relative" }}>
        <div ref={box} className="chartbox" />
        {state !== "ok" && <div className="empty" style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
          {state === "loading" ? "Loading candles…" : state === "empty" ? "No candle data available for this token." : `Could not load candles: ${err}`}</div>}
      </div>
      <div className="chartcap">Spot price (deepest DEX pool) · CoinGecko on-chain API. Counter fills at the on-chain reference price.</div>
    </div>
  );
}
