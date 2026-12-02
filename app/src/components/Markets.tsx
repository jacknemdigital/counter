"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { useCounter } from "./CounterProvider";
import { TokenImg, Skel } from "./ui";
import { compactUsd, fmtPrice, fmtPct, fmtAmt } from "../lib/format";
import { demandFor, UniRow } from "../lib/market";
import { buildOpps } from "../lib/opps";
import { useRowsFor } from "../lib/hooks";

type SortKey = "mcap" | "change24h" | "collateral";
const TABS = ["Listed", "Trending", "Gainers", "Losers", "Discover"] as const;
type Tab = (typeof TABS)[number];
const VIEW: Record<string, string> = { Trending: "trending", Gainers: "gainers", Losers: "losers", Discover: "all" };
const PAGE = 50;
const pctCls = (n: number | null | undefined) => (n == null ? "muted" : n >= 0 ? "long" : "short");

/** Real 1h candles → tiny polyline. Cached per session; never synthesized. */
const spCache = new Map<string, number[] | null>();
function useSparks(mints: string[]) {
  const [, tick] = useState(0);
  const k = mints.join(",");
  useEffect(() => {
    let dead = false;
    const need = mints.filter((m) => !spCache.has(m));
    let i = 0;
    const worker = async () => {
      while (i < need.length && !dead) {
        const m = need[i++];
        try {
          const j = await (await fetch(`/api/ohlcv?mint=${m}&tf=1h`)).json();
          const c: number[] = (j.candles ?? []).slice(-24).map((x: any) => x.c).filter((x: any) => typeof x === "number");
          spCache.set(m, c.length >= 4 ? c : null);
        } catch { spCache.set(m, null); }
        if (!dead) tick((x) => x + 1);
      }
    };
    Promise.all([worker(), worker()]);
    return () => { dead = true; };
  }, [k]); // eslint-disable-line
  return spCache;
}
function Spark({ pts, up }: { pts: number[]; up: boolean }) {
  const w = 64, h = 24, lo = Math.min(...pts), hi = Math.max(...pts), r = hi - lo || 1;
  const d = pts.map((p, i) => `${((i / (pts.length - 1)) * w).toFixed(1)},${(h - 2 - ((p - lo) / r) * (h - 4)).toFixed(1)}`).join(" ");
  return <svg className="sp" width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden><polyline points={d} fill="none" stroke={up ? "var(--long)" : "var(--short)"} strokeWidth="1.25" strokeLinejoin="round" /></svg>;
}

export default function Markets() {
  const { markets, orders, listings, listingPos, loaded, loadError } = useCounter();
  const [tab, setTab] = useState<Tab>("Listed");
  const [sort, setSort] = useState<{ k: SortKey; dir: "asc" | "desc" } | null>(null);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ rows: UniRow[]; total: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [cands, setCands] = useState<UniRow[] | null>(null);
  const [mv, setMv] = useState<UniRow[] | null>(null);
  const [live, setLive] = useState<Map<string, any>>(new Map());
  const [retry, setRetry] = useState(0);

  const deployed = useMemo(() => markets.map((m) => {
    const mint = m.account.tokenMint.toBase58();
    return { mint, m, d: demandFor(m.publicKey, orders, listings, listingPos) };
  }), [markets, orders, listings, listingPos]);
  const opps = useMemo(() => buildOpps(markets, orders, listings, listingPos), [markets, orders, listings, listingPos]);
  const dMap = useMemo(() => new Map(deployed.map((x) => [x.mint, x])), [deployed]);
  const dRows = useRowsFor(useMemo(() => deployed.map((x) => x.mint), [deployed]));
  const dKey = deployed.map((x) => x.mint).join(",");

  // live token data for listed markets (CoinGecko, cached server-side)
  useEffect(() => {
    if (!dKey) return;
    let dead = false;
    fetch(`/api/tokens?mints=${dKey}`).then((r) => r.json()).then((j) => { if (!dead && j.rows) setLive(new Map(j.rows.map((t: any) => [t.mint, t]))); }).catch(() => {});
    return () => { dead = true; };
  }, [dKey]);

  const listedRows: UniRow[] = useMemo(() => deployed.map((x) => {
    const base = dRows.get(x.mint); const l = live.get(x.mint);
    if (!base && !l) return null;
    const r: UniRow = base ? { ...base } : { mint: x.mint, name: l.name, symbol: l.symbol, imageUrl: l.imageUrl, priceUsd: null, marketCapUsd: null, fdvUsd: null, liquidityUsd: null, volume24hUsd: null, change: { m5: null, h1: null, h6: null, h24: null } };
    if (l) { r.name = l.name || r.name; r.symbol = l.symbol || r.symbol; r.imageUrl = l.imageUrl ?? r.imageUrl; r.priceUsd = l.priceUsd ?? r.priceUsd; r.change = { ...r.change, h24: l.change24h ?? r.change.h24 }; if (l.marketCapUsd != null) { r.marketCapUsd = l.isFdv ? null : l.marketCapUsd; r.fdvUsd = l.isFdv ? l.marketCapUsd : r.fdvUsd; } }
    return r;
  }).filter(Boolean) as UniRow[], [deployed, dRows, live]);

  // candidates: recognizable (trending / active) eligible tokens not yet listed
  useEffect(() => {
    let dead = false;
    fetch(`/api/universe?view=eligible&sort=volume&pageSize=120`).then((r) => r.json()).then((j) => {
      if (dead || !j.rows) return;
      const rank = (r: any) => (r.sources?.includes("trending") ? 1e6 : 0) + (r.activityScore ?? 0);
      setCands([...j.rows].sort((a, b) => rank(b) - rank(a)).slice(0, 15));
    }).catch(() => !dead && setCands([]));
    return () => { dead = true; };
  }, []);

  // movers strip source: top |24h| among listed + eligible candidates
  useEffect(() => {
    let dead = false;
    Promise.all([fetch(`/api/universe?view=eligible&sort=change24h&dir=desc&pageSize=8`), fetch(`/api/universe?view=eligible&sort=change24h&dir=asc&pageSize=4`)])
      .then((rs) => Promise.all(rs.map((r) => r.json()))).then(([g, l]) => { if (!dead) setMv([...(g.rows ?? []), ...(l.rows ?? [])]); })
      .catch(() => !dead && setMv([]));
    return () => { dead = true; };
  }, []);
  const movers = useMemo(() => {
    if (mv == null || !loaded) return null;
    const m = new Map<string, UniRow>();
    for (const r of [...listedRows, ...mv]) if (r.change.h24 != null && !m.has(r.mint)) m.set(r.mint, r);
    return [...m.values()].sort((a, b) => Math.abs(b.change.h24!) - Math.abs(a.change.h24!)).slice(0, 10);
  }, [mv, listedRows, loaded]);
  const sparks = useSparks(useMemo(() => (movers ?? []).map((r) => r.mint), [movers]));

  // server-paginated tabs
  const serverTab = tab in VIEW;
  useEffect(() => { setPage(1); }, [tab, sort]);
  useEffect(() => {
    if (!serverTab) { setData(null); return; }
    let dead = false;
    setLoading(true); setErr(null);
    const p = new URLSearchParams({ view: VIEW[tab], page: String(page), pageSize: String(PAGE) });
    if (tab === "Gainers" || tab === "Losers") p.set("interval", "h24");
    else if (sort && sort.k !== "collateral") { p.set("sort", sort.k); p.set("dir", sort.dir); }
    fetch(`/api/universe?${p}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || r.statusText); return j; })
      .then((j) => { if (!dead) { setData({ rows: j.rows, total: j.total }); setLoading(false); } })
      .catch((e) => { if (!dead) { setErr(e.message); setLoading(false); } });
    return () => { dead = true; };
  }, [tab, sort, page, serverTab, retry]);

  const collOf = (mint: string) => { const x = dMap.get(mint); return x ? { l: x.d.restingLongs + x.d.listedLong, s: x.d.restingShorts + x.d.listedShort, n: x.d.listings } : null; };
  const rows: UniRow[] = useMemo(() => {
    if (serverTab) return data?.rows ?? [];
    const a = [...listedRows];
    if (!sort) a.sort((x, y) => ((collOf(y.mint) ? collOf(y.mint)!.l + collOf(y.mint)!.s : 0) - (collOf(x.mint) ? collOf(x.mint)!.l + collOf(x.mint)!.s : 0)) || ((y.volume24hUsd ?? 0) - (x.volume24hUsd ?? 0)));
    if (sort) {
      const val = (r: UniRow) => sort.k === "mcap" ? r.marketCapUsd ?? r.fdvUsd : sort.k === "change24h" ? r.change.h24 : (() => { const c = collOf(r.mint); return c ? c.l + c.s : null; })();
      a.sort((x, y) => { const p = val(x), q = val(y); if (p == null && q == null) return 0; if (p == null) return 1; if (q == null) return -1; return (p - q) * (sort.dir === "asc" ? 1 : -1); });
    }
    return a;
  }, [serverTab, data, listedRows, sort]); // eslint-disable-line
  const total = serverTab ? data?.total ?? 0 : rows.length;

  const th = (k: SortKey, label: string, tip?: string) => (
    <th className="right sort" title={tip} aria-sort={sort?.k === k ? (sort.dir === "desc" ? "descending" : "ascending") : "none"}
      onClick={() => setSort((s) => (s?.k === k ? (s.dir === "desc" ? { k, dir: "asc" } : null) : { k, dir: "desc" }))}>{label}{sort?.k === k ? (sort.dir === "desc" ? " ↓" : " ↑") : ""}</th>);

  const mcapCell = (r: UniRow) => r.marketCapUsd != null ? compactUsd(r.marketCapUsd) : r.fdvUsd != null ? <>{compactUsd(r.fdvUsd)} <span className="muted">FDV</span></> : "—";
  const collCell = (r: UniRow) => {
    const c = collOf(r.mint);
    if (!c || c.l + c.s <= 0) return <span className="muted">—</span>;
    return <span title={`Unmatched test-USDC: resting orders plus positions for sale${c.n ? ` (${c.n} listing${c.n === 1 ? "" : "s"})` : ""}. L = long side waiting, S = short side waiting.`}><span className="long">L {fmtAmt(c.l, 0)}</span> <span className="muted">·</span> <span className="short">S {fmtAmt(c.s, 0)}</span></span>;
  };
  /** Exactly one compact derivatives status per row. */
  const tagOf = (r: UniRow): [string, string, string] => {
    const x = dMap.get(r.mint);
    if (x) return x.m.account.paused ? ["Paused", "paused", "Market paused; trading is halted."] : x.d.orders + x.d.listings > 0 ? ["Active", "exec", "Active market with opposing orders or positions for sale."] : ["No opposing liquidity", "active", "Active market, but nothing is resting on either side yet."];
    return (r as any).screen?.tier === "eligible" ? ["Eligible", "elig", "Eligible, no market yet. Activation required."] : ["Ineligible", "inelig", "Does not pass the eligibility screen."];
  };

  const Row = ({ r, cand }: { r: UniRow; cand?: boolean }) => {
    const listed = dMap.has(r.mint); const tier = (r as any).screen?.tier; const [tg, tc, tt] = tagOf(r);
    return (
      <tr className={cand ? "dim" : ""}>
        <td><Link href={`/trade/${r.mint}`} className="tok" style={{ textDecoration: "none" }}><TokenImg url={r.imageUrl} /><b style={{ fontWeight: 600 }}>{r.symbol}</b><span className="muted" style={{ maxWidth: 160, overflow: "hidden", textOverflow: "ellipsis" }}>{r.name}</span></Link></td>
        <td className="right num">{fmtPrice(r.priceUsd)}</td>
        <td className={`right num ${pctCls(r.change.h24)}`}>{fmtPct(r.change.h24)}</td>
        <td className="right num">{mcapCell(r)}</td>
        <td className="right num">{cand ? <span className="muted">—</span> : collCell(r)}</td>
        <td><span className={`badge ${tc}`} title={tt}>{tg}</span></td>
        <td className="right"><div className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
          <Link className="btn sm ghost" href={`/trade/${r.mint}?mode=spot`} title="Spot: read-only Jupiter (mainnet) quote. Works for any token.">Spot</Link>
          {listed ? <>
            <Link className="btn sm o-long" href={`/trade/${r.mint}?side=long`} title="Open the trade panel with Long preselected. Nothing executes until you confirm.">Long</Link>
            <Link className="btn sm o-short" href={`/trade/${r.mint}?side=short`} title="Open the trade panel with Short preselected. Nothing executes until you confirm.">Short</Link></>
            : tier === "eligible" ? <Link className="btn sm" href={`/trade/${r.mint}`} title="Eligible token with no market yet. Opens the activation panel.">Activate</Link>
            : <Link className="btn sm ghost" href={`/trade/${r.mint}`} title="Not eligible for a market">View</Link>}
        </div></td>
      </tr>);
  };
  const head = (cand?: boolean) => <><colgroup><col /><col style={{ width: 130 }} /><col style={{ width: 100 }} /><col style={{ width: 130 }} /><col style={{ width: 200 }} /><col style={{ width: 150 }} /><col style={{ width: 200 }} /></colgroup><thead><tr><th>Market</th><th className="right">Price</th>{th("change24h", "24h")}{th("mcap", "Market cap", "Circulating market cap; FDV shown when circulating is unavailable.")}{cand ? <th className="right">Counterparty collateral</th> : th("collateral", "Counterparty collateral", "Unmatched test-USDC waiting on each side (resting orders and positions for sale). Sortable on the Listed tab.")}<th>Derivatives</th><th className="right"></th></tr></thead></>;
  const candRows = (cands ?? []).filter((r) => !dMap.has(r.mint));

  return (
    <div>
      <div className="movers" aria-label="Top movers">
        {!movers ? Array.from({ length: 6 }).map((_, i) => <div key={i} className="mv"><Skel w="120px" /></div>)
          : movers.length ? movers.map((r) => { const p = sparks.get(r.mint); const up = (r.change.h24 ?? 0) >= 0; return (
            <Link key={r.mint} href={`/trade/${r.mint}`} className="mv" title={`${r.name} · 24h`}>
              <TokenImg url={r.imageUrl} size={22} />
              <div className="c"><b>{r.symbol}</b><span className="num">{fmtPrice(r.priceUsd)}</span></div>
              <div className="c" style={{ alignItems: "flex-end" }}><span className={`pc num ${pctCls(r.change.h24)}`}>{fmtPct(r.change.h24)}</span></div>
              {p ? <Spark pts={p} up={up} /> : null}
            </Link>); }) : <div className="empty" style={{ width: "100%" }}>No movers in the current snapshot.</div>}
      </div>

      <div className="row" style={{ padding: "0 12px", borderBottom: "1px solid var(--border)" }}>
        <div className="tabs" style={{ borderBottom: 0, overflowX: "auto" }}>
          {TABS.map((t) => <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)} title={t === "Discover" ? "All tokens in the discovery snapshot" : undefined}>{t === "Discover" ? "Discover (all)" : t}</button>)}
        </div>
        <span className="grow" />
        <span className="muted small">{tab === "Listed" ? (loaded ? `${markets.length} market${markets.length === 1 ? "" : "s"}` : "") : loading ? "Loading…" : `${fmtAmt(total, 0)} tokens`}</span>
        <Link href="/intelligence" className="t2 small" style={{ marginLeft: 8 }}>Market data</Link>
      </div>

      {(err || loadError) && <div className="notice err" style={{ margin: 12 }}>{err ? `Could not load token universe: ${err}` : `Could not load on-chain markets: ${loadError}`} <button className="btn sm" onClick={() => setRetry((x) => x + 1)}><RefreshCw size={12} /> Retry</button></div>}

      {tab === "Listed" && opps.length > 0 && <div style={{ padding: "8px 12px", borderBottom: "1px solid var(--border)" }}>
        <div className="small t2" style={{ marginBottom: 6 }}>Liquidity waiting · live, updates every 5s · collateral in test-USDC, notional = collateral × leverage</div>
        <div className="row" style={{ gap: 8, overflowX: "auto", paddingBottom: 2 }}>
          {opps.slice(0, 6).map((o) => <Link key={o.key} href={o.href} className="mcard" style={{ minWidth: 230, border: "1px solid var(--border)", borderRadius: 6 }}>
            <div className="l1"><span>{dRows.get(o.mint)?.symbol ?? o.mint.slice(0, 4)}</span><span className="grow" /><span className={`badge ${o.waitingSide === "long" ? "exec" : "paused"}`}>{o.action}</span></div>
            <div className="l2">{o.text}</div>
            <div className="l2 num">{fmtAmt(o.collateral, 0)} collateral · {fmtAmt(o.notional, 0)} notional ({o.leverage}×)</div>
          </Link>)}
        </div></div>}

      <div className="tablewrap">
        <table className="t" style={{ tableLayout: "fixed" }}>
          {head()}
          <tbody>
            {rows.map((r) => <Row key={r.mint} r={r} />)}
            {(serverTab ? loading : !loaded) && Array.from({ length: rows.length ? 2 : 8 }).map((_, i) => <tr key={"s" + i}><td><Skel w="140px" /></td>{Array.from({ length: 5 }).map((_, j) => <td key={j}><Skel w="60px" /></td>)}</tr>)}
          </tbody>
        </table>
        {loaded && !serverTab && !rows.length && <div className="empty">No deployed Counter markets on this deployment. Activate a candidate below.</div>}
        {serverTab && !loading && !rows.length && !err && <div className="empty">No tokens match.</div>}
      </div>

      {serverTab && <div className="row" style={{ padding: 12, justifyContent: "flex-end" }}>
        <button className="btn sm" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}>Prev</button>
        <span className="small t2">Page {page} / {Math.max(1, Math.ceil(total / PAGE))}</span>
        <button className="btn sm" disabled={page * PAGE >= total || loading} onClick={() => setPage(page + 1)}>Next</button>
      </div>}

      {tab === "Listed" && <>
        <div className="secthead" style={{ marginTop: 8 }}>Candidates · activation required<span className="muted" style={{ fontWeight: 400 }}>eligible tokens with no Counter market yet</span></div>
        <div className="tablewrap"><table className="t" style={{ tableLayout: "fixed" }}>{head(true)}<tbody>
          {candRows.map((r) => <Row key={r.mint} r={r} cand />)}
          {cands == null && Array.from({ length: 4 }).map((_, i) => <tr key={i}><td><Skel w="140px" /></td>{Array.from({ length: 5 }).map((_, j) => <td key={j}><Skel w="60px" /></td>)}</tr>)}
        </tbody></table>
        {cands != null && !candRows.length && <div className="empty">No candidates in the current snapshot.</div>}</div>
      </>}
    </div>
  );
}
