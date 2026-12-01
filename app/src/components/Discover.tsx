"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { useCounter } from "./CounterProvider";
import { StatusBadge, Status, TokenImg, Skel } from "./ui";
import { compactUsd, fmtPrice, fmtPct, fmtAmt } from "../lib/format";
import { USDC } from "../lib/client";

type Row = { mint: string; name: string; symbol: string; imageUrl: string | null; priceUsd: number | null; change24h: number | null; marketCapUsd: number | null; isFdv: boolean; liquidityUsd: number | null; volume24hUsd: number | null; source?: string; prescreen?: "eligible" | "ineligible" | "insufficient" };
type SortKey = "priceUsd" | "change24h" | "marketCapUsd" | "liquidityUsd" | "volume24hUsd";
const TABS = ["All", "Counter markets", "Eligible", "Trending"] as const;

export default function Discover() {
  const router = useRouter();
  const q = (useSearchParams().get("q") || "").trim().toLowerCase();
  const { markets, orders, loaded, loadError } = useCounter();
  const [rows, setRows] = useState<Row[]>([]);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>("All");
  const [sort, setSort] = useState<{ k: SortKey; dir: 1 | -1 } | null>(null);
  const [mrows, setMrows] = useState<Row[]>([]);

  const load = useCallback(async (p: number) => {
    setLoading(true); setErr(null);
    try {
      const r = await fetch(`/api/discover?page=${p}`); const j = await r.json();
      if (!r.ok) throw new Error(j.error || r.statusText);
      setRows((prev) => { const seen = new Set(prev.map((x) => x.mint)); return [...prev, ...j.rows.filter((x: Row) => !seen.has(x.mint))]; });
      setPage(p);
    } catch (e: any) { setErr(e.message); }
    setLoading(false);
  }, []);
  useEffect(() => { load(1); }, [load]);

  const mintOf = (m: any) => m.account.tokenMint.toBase58();
  const mkMap = useMemo(() => new Map(markets.map((m) => [mintOf(m), m])), [markets]);
  const mintKey = useMemo(() => markets.map(mintOf).sort().join(","), [markets]);
  useEffect(() => { // token data for active markets that aren't in the discover list
    if (!mintKey) return;
    fetch(`/api/tokens?mints=${mintKey}`).then((r) => r.json()).then((j) => setMrows(j.rows || [])).catch(() => {});
  }, [mintKey]);

  const oi = (mint: string) => {
    const m = mkMap.get(mint); if (!m) return null;
    let l = 0, s = 0;
    for (const o of orders) if (o.account.market.equals(m.publicKey)) { const r = Number(o.account.remaining.toString()) / USDC; if ("long" in o.account.side) l += r; else s += r; }
    return l || s ? `L ${fmtAmt(l)} · S ${fmtAmt(s)}` : null;
  };
  const statusOf = (r: Row): Status => { const m = mkMap.get(r.mint); return m ? (m.account.paused ? "paused" : "active") : r.prescreen || "insufficient"; };

  const all = useMemo(() => { const seen = new Set(rows.map((r) => r.mint)); return [...mrows.filter((r) => !seen.has(r.mint)), ...rows]; }, [rows, mrows]);
  const view = useMemo(() => {
    let v = all.filter((r) => !q || r.name.toLowerCase().includes(q) || r.symbol.toLowerCase().includes(q) || r.mint.toLowerCase() === q);
    if (tab === "Counter markets") v = v.filter((r) => mkMap.has(r.mint));
    if (tab === "Eligible") v = v.filter((r) => r.prescreen === "eligible" && !mkMap.has(r.mint));
    if (tab === "Trending") v = v.filter((r) => r.source === "trending");
    const pin = (r: Row) => (mkMap.has(r.mint) ? 0 : 1);
    return [...v].sort((a, b) => (tab === "All" ? pin(a) - pin(b) : 0) || (sort ? ((a[sort.k] ?? -Infinity) - (b[sort.k] ?? -Infinity)) * sort.dir : 0));
  }, [all, q, tab, sort, mkMap]);

  const th = (k: SortKey, label: string) => (
    <th className="right sort" onClick={() => setSort((s) => (s?.k === k ? (s.dir === -1 ? { k, dir: 1 } : null) : { k, dir: -1 }))}>{label}{sort?.k === k ? (sort.dir === -1 ? " ↓" : " ↑") : ""}</th>
  );
  return (
    <div className="panel">
      <div className="row" style={{ padding: "12px 12px 0", gap: 24 }}>
        <h1>Discover</h1>
        <span className="t2">Active markets <b className="num">{loaded ? markets.length : "—"}</b></span>
        <span className="t2">Tokens screened <b className="num">{rows.length}</b></span>
        <span className="grow" />
        {q && <span className="t2">Filter: “{q}” <button className="btn sm" onClick={() => router.push("/")}>Clear</button></span>}
      </div>
      <div className="tabs" style={{ marginTop: 8, padding: "0 4px" }}>
        {TABS.map((t) => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t}</button>)}
      </div>
      {(err || loadError) && (
        <div className="notice err" style={{ margin: 12 }}>
          {err ? `Could not load token list: ${err}` : `Could not load on-chain markets: ${loadError}`}{" "}
          <button className="btn sm" onClick={() => { load(page || 1); }}><RefreshCw size={12} /> Retry</button>
        </div>
      )}
      <div className="tablewrap">
        <table className="t">
          <thead><tr><th>Token</th>{th("priceUsd", "Price")}{th("change24h", "24h")}{th("marketCapUsd", "Mkt cap")}{th("liquidityUsd", "Liquidity")}{th("volume24hUsd", "24h vol")}<th>Counter</th><th className="right">Open interest (resting)</th></tr></thead>
          <tbody>
            {view.map((r) => { const o = oi(r.mint); return (
              <tr key={r.mint} className="click" onClick={() => router.push(`/trade/${r.mint}`)}>
                <td><div className="tok"><TokenImg url={r.imageUrl} /><span style={{ fontWeight: 500 }}>{r.name}</span><span className="muted">{r.symbol}</span></div></td>
                <td className="right num">{fmtPrice(r.priceUsd)}</td>
                <td className={`right num ${r.change24h == null ? "muted" : r.change24h >= 0 ? "long" : "short"}`}>{fmtPct(r.change24h)}</td>
                <td className="right num">{compactUsd(r.marketCapUsd)}{r.isFdv && <span className="muted small"> FDV</span>}</td>
                <td className="right num">{compactUsd(r.liquidityUsd)}</td>
                <td className="right num">{compactUsd(r.volume24hUsd)}</td>
                <td><StatusBadge s={statusOf(r)} /></td>
                <td className="right num">{mkMap.has(r.mint) ? (o ? `${o} test-USDC` : "—") : <span className="muted">—</span>}</td>
              </tr>); })}
            {loading && Array.from({ length: view.length ? 2 : 8 }).map((_, i) => <tr key={"s" + i}><td><Skel w="140px" /></td>{Array.from({ length: 7 }).map((_, j) => <td key={j}><Skel w="60px" /></td>)}</tr>)}
          </tbody>
        </table>
        {!loading && !view.length && !err && <div className="empty">{tab === "Counter markets" ? "No active Counter markets on this deployment." : "No tokens match."}</div>}
      </div>
      <div className="row" style={{ padding: 12, justifyContent: "space-between" }}>
        <span className="muted small">Eligible* is a cheap pre-screen only (liquidity, volume, market cap, pool age). The full assessment runs on the token page. Data: CoinGecko on-chain API.</span>
        {page < 5 && <button className="btn" disabled={loading} onClick={() => load(page + 1)}>Load more</button>}
      </div>
    </div>
  );
}
