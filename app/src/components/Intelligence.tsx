"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useCounter } from "./CounterProvider";
import { StatusBadge, Status, TokenImg, Skel } from "./ui";
import { compactUsd, fmtPrice, fmtPct, fmtAmt } from "../lib/format";
import { demandFor, executableText, Demand, UniRow } from "../lib/market";
import { useRowsFor } from "../lib/hooks";
import { buildOpps } from "../lib/opps";

type SortKey = "mcap" | "liquidity" | "volume" | "change24h";
const TABS = ["All", "Counter markets", "Eligible", "Trending", "New", "Volume", "Watchlist"] as const;
const VIEW: Record<string, string> = { All: "all", Eligible: "eligible", Trending: "trending", New: "new", Volume: "volume" };
const MOVERS = ["Opportunities", "Trending (CoinGecko)", "Gainers", "Losers", "Volume spikes", "New eligible", "Liquidity changes"] as const;
const IVS = [["m5", "5m"], ["h1", "1h"], ["h6", "6h"], ["h24", "24h"]] as const;
const PAGE = 50;
const pctCls = (n: number | null | undefined) => (n == null ? "muted" : n >= 0 ? "long" : "short");

function useDebounced<T>(v: T, ms: number) {
  const [d, setD] = useState(v);
  useEffect(() => { const t = setTimeout(() => setD(v), ms); return () => clearTimeout(t); }, [v, ms]);
  return d;
}

export default function Intelligence() {
  const { markets, orders, listings, listingPos, loaded } = useCounter();

  const [uni, setUni] = useState<{ generatedAt: string; stats: any } | null>(null);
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

  const statusOf = (r: UniRow): Status => {
    const x = dMap.get(r.mint);
    if (x) return x.m.account.paused ? "paused" : x.d.orders + x.d.listings > 0 ? "executable" : "deployed";
    return r.screen?.tier ?? "insufficient";
  };

  // movers fetch
  useEffect(() => {
    if (mv === "Opportunities") { setMvRows(null); return; }
    let dead = false; setMvRows(null); setMvErr(null);
    const view = { "Trending (CoinGecko)": "trending", Gainers: "gainers", Losers: "losers", "Volume spikes": "volume-spikes", "New eligible": "new-eligible", "Liquidity changes": "liquidity-changes" }[mv];
    fetch(`/api/universe?view=${view}&interval=${iv}&pageSize=8`).then((r) => r.json()).then((j) => { if (!dead) { if (j.error) setMvErr(j.error); else { setMvRows(j.rows); setUni((u) => u ?? { generatedAt: j.generatedAt, stats: j.stats }); } } })
      .catch((e) => !dead && setMvErr(e.message));
    return () => { dead = true; };
  }, [mv, iv]);
  // stats strip needs the universe snapshot even on local tabs
  useEffect(() => { if (!uni) fetch("/api/universe?pageSize=1").then((r) => r.json()).then((j) => j.stats && setUni({ generatedAt: j.generatedAt, stats: j.stats })).catch(() => {}); }, []); // eslint-disable-line

  const snap = uni?.generatedAt ? new Date(uni.generatedAt).toISOString().slice(11, 16) + " UTC" : "—";

  // opportunities: deployed markets ranked by real unmatched collateral, then activity score
  const opps = useMemo(() => deployed
    .map((x) => ({ ...x, row: dRows.get(x.mint) }))
    .sort((a, b) => (b.d.total - a.d.total) || ((b.row?.activityScore ?? 0) - (a.row?.activityScore ?? 0)))
    .slice(0, 8), [deployed, dRows]);

  const liq = useMemo(() => buildOpps(markets, orders, listings, listingPos), [markets, orders, listings, listingPos]);
  const symOf = (mint: string) => dRows.get(mint)?.symbol ?? mint.slice(0, 4);
  const Stat = ({ l, v, t }: { l: string; v: string; t?: string }) => <div className="stat"><span className={`l ${t ? "tip" : ""}`} data-tip={t}>{l}</span><span className="v num">{v}</span></div>;
  const mvCard = (r: UniRow) => {
    const s = statusOf(r);
    const val = mv === "Trending (CoinGecko)" ? fmtPct(r.change.h24)
      : mv === "Volume spikes" ? (r.volumeSpike != null ? `${r.volumeSpike.toFixed(1)}× 1h vs 24h avg` : "—")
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
      <div className="row" style={{ padding: "0 12px" }}><h1>Market data</h1><span className="muted">Discovery snapshot and opportunities</span><span className="grow" /><Link href="/" className="t2">Back to markets</Link></div>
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
        <div className="row" style={{ padding: "8px 12px", borderBottom: "1px solid var(--border)" }}>
          <h2>Liquidity opportunities</h2><span className="muted small">real resting orders and positions for sale · live, updates every 5s</span>
        </div>
        {!loaded ? <div className="movers-grid">{Array.from({ length: 3 }).map((_, i) => <div key={i} className="mcard"><Skel w="50%" /></div>)}</div>
          : liq.length ? <div className="movers-grid">{liq.slice(0, 18).map((o) => (
            <Link key={o.key} href={o.href} className="mcard">
              <div className="l1"><span>{symOf(o.mint)}</span><span className="grow" /><span className={`badge ${o.waitingSide === "long" ? "exec" : "paused"}`}>{o.action}</span></div>
              <div className="l2">{o.text} → {o.action === "Short" || o.action === "Long" ? `open a ${o.action}` : o.action}</div>
              <div className="l2 num">Collateral {fmtAmt(o.collateral, 0)} test-USDC · Notional {fmtAmt(o.notional, 0)} ({o.leverage}×)</div>
            </Link>))}</div>
          : <div className="empty">No unmatched orders or positions for sale right now. Post the first order on any market.</div>}
      </div>

      <div className="muted small" style={{ padding: "0 12px" }}>Tiers come from the discovery screen (<a href="https://github.com/jacknemdigital/counter/blob/main/docs/ELIGIBILITY.md" target="_blank" rel="noreferrer" style={{ textDecoration: "underline" }}>eligibility methodology</a>). Eligible is not safe and not counterparty demand. Market data: CoinGecko on-chain API snapshot; market cap is circulating only, FDV shown when unavailable.</div>
    </div>
  );
}
