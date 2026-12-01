"use client";
import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { RefreshCw, Star, ChevronDown, ChevronRight } from "lucide-react";
import { useCounter } from "./CounterProvider";
import { StatusBadge, Status, TokenImg, Skel } from "./ui";
import { compactUsd, fmtPrice, fmtPct, fmtAmt } from "../lib/format";
import { demandFor, executableText, Demand, UniRow } from "../lib/market";
import { useRowsFor, useLocal } from "../lib/hooks";

type SortKey = "mcap" | "liquidity" | "volume" | "change24h";
const TABS = ["All", "Counter markets", "Eligible", "Trending", "New", "Volume", "Watchlist"] as const;
const VIEW: Record<string, string> = { All: "all", Eligible: "eligible", Trending: "trending", New: "new", Volume: "volume" };
const MOVERS = ["Opportunities", "Gainers", "Losers", "Volume spikes", "New eligible", "Liquidity changes"] as const;
const IVS = [["m5", "5m"], ["h1", "1h"], ["h6", "6h"], ["h24", "24h"]] as const;
const PAGE = 50;
const pctCls = (n: number | null | undefined) => (n == null ? "muted" : n >= 0 ? "long" : "short");

function useDebounced<T>(v: T, ms: number) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

export default function Discover() {
  const sp = useSearchParams();
  const router = useRouter();
  const { markets, orders, listings, listingPos, loaded, loadError, now } = useCounter();
  const [q, setQ] = useState(sp.get("q") || "");
  useEffect(() => { setQ(sp.get("q") || ""); }, [sp]);
  const dq = useDebounced(q.trim(), 300);

  const [uni, setUni] = useState<{ generatedAt: string; stats: any } | null>(null);
  const [tab, setTab] = useState<(typeof TABS)[number]>("All");
  const [sort, setSort] = useState<{ k: SortKey; dir: "asc" | "desc" } | null>(null);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ rows: UniRow[]; total: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [watch, setWatch] = useLocal<string[]>("counter.watch", []);
  const [open, setOpen] = useState<string | null>(null);
  const [mv, setMv] = useState<(typeof MOVERS)[number]>("Opportunities");
  const [iv, setIv] = useState<"m5" | "h1" | "h6" | "h24">("h1");
  const [mvRows, setMvRows] = useState<UniRow[] | null>(null);
  const [mvErr, setMvErr] = useState<string | null>(null);

  // deployed markets
  const deployed = useMemo(() => markets.map((m) => {
    const mint = m.account.tokenMint.toBase58();
    return { mint, m, d: demandFor(m.publicKey, orders, listings, listingPos) as Demand };
  }), [markets, orders, listings, listingPos]);
  const dMap = useMemo(() => new Map(deployed.map((x) => [x.mint, x])), [deployed]);
  const withOrders = deployed.filter((x) => x.d.orders + x.d.listings > 0).length;
  const dRows = useRowsFor(deployed.map((x) => x.mint));
  const wRows = useRowsFor(watch.slice(0, 40));

  const statusOf = (r: UniRow): Status => {
    const x = dMap.get(r.mint);
    if (x) return x.m.account.paused ? "paused" : x.d.orders + x.d.listings > 0 ? "executable" : "deployed";
    return r.screen?.tier ?? "insufficient";
  };

  // main table fetch (server-side pagination)
  const serverTab = tab in VIEW;
  useEffect(() => { setPage(1); }, [tab, dq, sort]);
  useEffect(() => {
    if (!serverTab) { setData(null); setLoading(false); return; }
    let dead = false;
    setLoading(true); setErr(null);
    const p = new URLSearchParams({ view: VIEW[tab], page: String(page), pageSize: String(PAGE) });
    if (dq) p.set("q", dq);
    if (sort) { p.set("sort", sort.k); p.set("dir", sort.dir); }
    fetch(`/api/universe?${p}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.statusText); return j; })
      .then((j) => { if (dead) return; setData({ rows: j.rows, total: j.total }); setUni({ generatedAt: j.generatedAt, stats: j.stats }); setLoading(false); })
      .catch((e) => { if (!dead) { setErr(e.message); setLoading(false); } });
    return () => { dead = true; };
  }, [tab, dq, sort, page, serverTab]);

  // movers fetch
  useEffect(() => {
    if (mv === "Opportunities") { setMvRows(null); return; }
    let dead = false; setMvRows(null); setMvErr(null);
    const view = { Gainers: "gainers", Losers: "losers", "Volume spikes": "volume-spikes", "New eligible": "new-eligible", "Liquidity changes": "liquidity-changes" }[mv];
    fetch(`/api/universe?view=${view}&interval=${iv}&pageSize=8`).then((r) => r.json()).then((j) => { if (!dead) { if (j.error) setMvErr(j.error); else { setMvRows(j.rows); setUni((u) => u ?? { generatedAt: j.generatedAt, stats: j.stats }); } } })
      .catch((e) => !dead && setMvErr(e.message));
    return () => { dead = true; };
  }, [mv, iv]);
  // stats strip needs the universe snapshot even on local tabs
  useEffect(() => { if (!uni) fetch("/api/universe?pageSize=1").then((r) => r.json()).then((j) => j.stats && setUni({ generatedAt: j.generatedAt, stats: j.stats })).catch(() => {}); }, []); // eslint-disable-line

  // table rows by tab
  const rows: UniRow[] = useMemo(() => {
    const filt = (a: UniRow[]) => !dq ? a : a.filter((r) => r.mint === dq || r.name.toLowerCase().startsWith(dq.toLowerCase()) || r.symbol.toLowerCase().startsWith(dq.toLowerCase()));
    if (tab === "Counter markets") return filt(deployed.map((x) => dRows.get(x.mint)).filter(Boolean) as UniRow[]);
    if (tab === "Watchlist") return filt(watch.map((m) => wRows.get(m)).filter(Boolean) as UniRow[]);
    return data?.rows ?? [];
  }, [tab, data, deployed, dRows, watch, wRows, dq]);
  const total = serverTab ? data?.total ?? 0 : rows.length;

  const th = (k: SortKey, label: string) => (
    <th className="right sort" onClick={() => serverTab && setSort((s) => (s?.k === k ? (s.dir === "desc" ? { k, dir: "asc" } : null) : { k, dir: "desc" }))}>{label}{sort?.k === k ? (sort.dir === "desc" ? " ↓" : " ↑") : ""}</th>
  );
  const toggleWatch = (m: string) => setWatch(watch.includes(m) ? watch.filter((x) => x !== m) : [...watch, m]);
  const snap = uni?.generatedAt ? new Date(uni.generatedAt).toISOString().slice(11, 16) + " UTC" : "—";

  // opportunities: deployed markets ranked by real unmatched collateral, then activity score
  const opps = useMemo(() => deployed
    .map((x) => ({ ...x, row: dRows.get(x.mint) }))
    .sort((a, b) => (b.d.total - a.d.total) || ((b.row?.activityScore ?? 0) - (a.row?.activityScore ?? 0)))
    .slice(0, 8), [deployed, dRows]);

  const Stat = ({ l, v, t }: { l: string; v: string; t?: string }) => <div className="stat"><span className={`l ${t ? "tip" : ""}`} data-tip={t}>{l}</span><span className="v num">{v}</span></div>;
  const mvCard = (r: UniRow) => {
    const s = statusOf(r);
    const val = mv === "Volume spikes" ? (r.volumeSpike != null ? `${r.volumeSpike.toFixed(1)}× 1h vs 24h avg` : "—")
      : mv === "Liquidity changes" ? fmtPct(r.liquidityChangePct ?? null)
      : mv === "New eligible" ? (r.poolAgeDays != null ? `pool ${r.poolAgeDays.toFixed(0)}d old` : "—") : fmtPct(r.change[iv]);
    const cls = mv === "Gainers" || mv === "Losers" ? pctCls(r.change[iv]) : "t2";
    return (
      <Link key={r.mint} href={`/trade/${r.mint}`} className="mcard">
        <div className="l1"><TokenImg url={r.imageUrl} size={18} /><span>{r.symbol}</span><span className="grow" /><span className={`num ${cls}`}>{val}</span></div>
        <div className="l2">{fmtPrice(r.priceUsd)} · liq {compactUsd(r.liquidityUsd)} · vol {compactUsd(r.volume24hUsd)}</div>
        <div><StatusBadge s={s} /></div>
      </Link>);
  };

  return (
    <div className="stack">
      <div className="panel stats">
        <Stat l="Tokens analyzed" v={uni ? fmtAmt(uni.stats.analyzed, 0) : "—"} t="Size of the discovery universe snapshot." />
        <Stat l="Eligible" v={uni ? fmtAmt(uni.stats.eligible, 0) : "—"} t="Pass the eligibility screen. Not safety, not demand." />
        <Stat l="Deployed markets" v={loaded ? String(markets.length) : "—"} t="On-chain Counter V2 markets." />
        <Stat l="Markets with opposing orders" v={loaded ? String(withOrders) : "—"} t="Deployed markets with at least one resting order or position for sale." />
        <Stat l="Snapshot" v={snap} t="Discovery data snapshot time. Prices on the table are from that snapshot." />
      </div>

      <div className="panel">
        <div className="row" style={{ padding: "8px 12px", borderBottom: "1px solid var(--border)", flexWrap: "wrap" }}>
          <h2 style={{ marginRight: 8 }}>Market movers &amp; opportunities</h2>
          <div className="seg">{MOVERS.map((t) => <button key={t} className={mv === t ? "on" : ""} onClick={() => setMv(t)}>{t}</button>)}</div>
          <span className="grow" />
          {(mv === "Gainers" || mv === "Losers") && <div className="seg">{IVS.map(([k, l]) => <button key={k} className={iv === k ? "on" : ""} onClick={() => setIv(k)}>{l}</button>)}</div>}
        </div>
        <div className="movers-grid">
          {mv === "Opportunities" ? (!loaded ? Array.from({ length: 4 }).map((_, i) => <div key={i} className="mcard"><Skel w="50%" /></div>)
            : opps.length ? opps.map((x) => (
              <Link key={x.mint} href={`/trade/${x.mint}`} className="mcard">
                <div className="l1"><TokenImg url={x.row?.imageUrl} size={18} /><span>{x.row?.symbol ?? x.mint.slice(0, 4)}</span><span className="grow" />{x.d.orders + x.d.listings > 0 && !x.m.account.paused ? <span className="badge exec">Executable now</span> : <span className="badge active">Deployed</span>}</div>
                <div className="l2">{x.m.account.paused ? "Market paused" : executableText(x.d)}</div>
              </Link>))
              : <div className="empty" style={{ gridColumn: "1 / -1" }}>No deployed markets yet. Open an eligible token and create the first market.</div>)
            : mvErr ? <div className="notice err" style={{ gridColumn: "1 / -1" }}>{mvErr}</div>
            : !mvRows ? Array.from({ length: 4 }).map((_, i) => <div key={i} className="mcard"><Skel w="50%" /></div>)
            : mvRows.length ? mvRows.map(mvCard)
            : <div className="empty" style={{ gridColumn: "1 / -1" }}>{mv === "Liquidity changes" ? "Liquidity change needs a previous snapshot; none is available yet." : "Nothing matches in this snapshot."}</div>}
        </div>
      </div>

      <div className="panel">
        <div className="row" style={{ padding: "12px 12px 0", gap: 12 }}>
          <h1>Discover</h1>
          <input style={{ width: 260, height: 30 }} placeholder="Search name, symbol prefix or exact mint" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search tokens" />
          <span className="grow" />
          <span className="muted small">{loading ? "Loading…" : `${fmtAmt(total, 0)} tokens`}</span>
        </div>
        <div className="tabs" style={{ marginTop: 8, padding: "0 4px", overflowX: "auto" }}>
          {TABS.map((t) => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>{t}{t === "Watchlist" && watch.length ? ` (${watch.length})` : ""}</button>)}
        </div>
        {(err || loadError) && (
          <div className="notice err" style={{ margin: 12 }}>
            {err ? `Could not load token universe: ${err}` : `Could not load on-chain markets: ${loadError}`}{" "}
            <button className="btn sm" onClick={() => { setSort(sort ? { ...sort } : null); }}><RefreshCw size={12} /> Retry</button>
          </div>
        )}
        <div className="tablewrap">
          <table className="t">
            <thead><tr><th>Token</th><th className="right">Price</th><th className="right">1h</th>{th("change24h", "24h")}{th("mcap", "Mkt cap")}{th("liquidity", "Liquidity")}{th("volume", "24h vol")}<th>Counter status</th><th className="right">Executable demand</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const x = dMap.get(r.mint); const isOpen = open === r.mint;
                return (
                  <Fragment key={r.mint}>
                    <tr className="click" onClick={() => setOpen(isOpen ? null : r.mint)}>
                      <td><div className="tok">
                        <button className={`star ${watch.includes(r.mint) ? "on" : ""}`} aria-label="Watchlist" onClick={(e) => { e.stopPropagation(); toggleWatch(r.mint); }}><Star size={14} fill={watch.includes(r.mint) ? "currentColor" : "none"} /></button>
                        {isOpen ? <ChevronDown size={12} className="muted" /> : <ChevronRight size={12} className="muted" />}
                        <TokenImg url={r.imageUrl} />
                        <Link href={`/trade/${r.mint}`} onClick={(e) => e.stopPropagation()} style={{ fontWeight: 500, color: "var(--text)" }}>{r.name}</Link><span className="muted">{r.symbol}</span></div></td>
                      <td className="right num">{fmtPrice(r.priceUsd)}</td>
                      <td className={`right num ${pctCls(r.change.h1)}`}>{fmtPct(r.change.h1)}</td>
                      <td className={`right num ${pctCls(r.change.h24)}`}>{fmtPct(r.change.h24)}</td>
                      <td className="right num">{r.marketCapUsd != null ? compactUsd(r.marketCapUsd) : r.fdvUsd != null ? <span className="muted">FDV {compactUsd(r.fdvUsd)}</span> : "—"}</td>
                      <td className="right num">{compactUsd(r.liquidityUsd)}</td>
                      <td className="right num">{compactUsd(r.volume24hUsd)}</td>
                      <td><StatusBadge s={statusOf(r)} /></td>
                      <td className="right num">{x ? (x.d.total > 0 ? <span className="tip r" data-tip={executableText(x.d)}>{fmtAmt(x.d.restingLongs)} L / {fmtAmt(x.d.restingShorts)} S{x.d.listings ? ` +${x.d.listings} sale` : ""}</span> : <span className="muted">none</span>) : <span className="muted">—</span>}</td>
                    </tr>
                    {isOpen && <tr><td colSpan={9} style={{ height: "auto", background: "var(--bg)" }}>
                      {r.screen ? <>
                        <div className="fgrid">{r.screen.factors.map((f) => (
                          <div key={f.key} className="f"><b className={f.status}>{f.status === "pass" ? "Pass" : f.status === "warn" ? "Warn" : f.status === "fail" ? "Fail" : "Unknown"}</b> · {f.label}: <span className="t2">{String(f.value)}</span><div className="muted small" style={{ whiteSpace: "normal" }}>{f.detail}</div></div>))}</div>
                        <div className="muted small" style={{ padding: "0 12px 10px" }}>Eligibility ≠ safety or counterparty demand. <Link href={`/trade/${r.mint}`}>Open market page</Link></div>
                      </> : <div className="muted small" style={{ padding: 12 }}>No eligibility screen for this token in the snapshot. <Link href={`/trade/${r.mint}`}>Open market page</Link></div>}
                    </td></tr>}
                  </Fragment>);
              })}
              {loading && Array.from({ length: rows.length ? 2 : 8 }).map((_, i) => <tr key={"s" + i}><td><Skel w="140px" /></td>{Array.from({ length: 8 }).map((_, j) => <td key={j}><Skel w="60px" /></td>)}</tr>)}
            </tbody>
          </table>
          {!loading && !rows.length && !err && <div className="empty">{tab === "Counter markets" ? "No deployed Counter markets on this deployment." : tab === "Watchlist" ? "Star a token to watch it. Saved in this browser only." : "No tokens match."}</div>}
        </div>
        <div className="row" style={{ padding: 12, justifyContent: "space-between" }}>
          <span className="muted small">Tiers come from the discovery screen (docs/ELIGIBILITY.md). Eligible ≠ safe and ≠ counterparty demand. Market data: CoinGecko on-chain API snapshot; mcap is circulating only, FDV shown when unavailable.</span>
          {serverTab && <div className="row"><button className="btn sm" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>Prev</button><span className="small t2">Page {page} / {Math.max(1, Math.ceil(total / PAGE))}</span><button className="btn sm" disabled={page * PAGE >= total || loading} onClick={() => setPage(page + 1)}>Next</button></div>}
        </div>
      </div>
    </div>
  );
}
