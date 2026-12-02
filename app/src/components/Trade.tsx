"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronDown, ChevronRight, RefreshCw, Info, ExternalLink, ShieldAlert, Link2, Check, Star } from "lucide-react";
import { watchStore, toggleWatch, linkFor } from "../lib/store";
import { buildLedger, LedgerTable, TopTraders } from "./Ledger";
import Chart from "./Chart";
import PositionsTable, { viewOf } from "./Positions";
import { useCounter, sigsOf } from "./CounterProvider";
import { StatusBadge, TokenImg, Skel } from "./ui";
import { txs, MAX_FILLS_PER_TX } from "../lib/tx";
import { fromPrice, equity, USDC, explorerTx } from "../lib/client";
import { compactUsd, fmtPrice, fmtPct, fmtAmt, short, ago } from "../lib/format";
import { Acc, tu, isLongSide, sideName, restrictedOf, PAUSE_REASON, demandFor } from "../lib/market";
import { useRowsFor, useLocal } from "../lib/hooks";
import { useSpot, SpotPanel, SpotBook } from "./Spot";

function CopyLink({ params, mint, label = "Copy link" }: { params?: Record<string, string>; mint: string; label?: string }) {
  const [ok, setOk] = useState(false);
  return <button className="copyb" title={label} aria-label={label} onClick={(e) => { e.stopPropagation(); const u = linkFor(mint, params); (navigator.clipboard?.writeText(u) ?? Promise.reject()).catch(() => { window.prompt("Copy link", u); }); setOk(true); setTimeout(() => setOk(false), 1500); }}>{ok ? <Check size={12} className="long" /> : <Link2 size={12} />}</button>;
}

type Tab = "pos" | "ord" | "trades" | "top" | "oracle" | "dev" | "act";

export default function Trade({ mint }: { mint: string }) {
  const router = useRouter();
  const c = useCounter();
  const { owner, markets, orders, positions: allPos, users, listings, listingPos, cfg, program, P, now, run, post, busy, activity, loaded, dataTs } = c;
  const tokenMint = useMemo(() => { try { return new PublicKey(mint); } catch { return null; } }, [mint]);
  const mk = useMemo(() => markets.find((m) => m.account.tokenMint.toBase58() === mint) as Acc | undefined, [markets, mint]);
  const m = mk?.account; const mpk = mk?.publicKey;
  const rows = useRowsFor([mint]); const row = rows.get(mint) ?? null;
  const mints = useMemo(() => markets.map((x) => x.account.tokenMint.toBase58()), [markets]);
  const mRows = useRowsFor(mints);
  const [, setLastMarket] = useLocal<string>("counter.market", "");
  useEffect(() => { if (m) setLastMarket(mint); }, [m, mint]); // eslint-disable-line

  const [assess, setAssess] = useState<any>(null);
  const [assessErr, setAssessErr] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("trades");
  const tabTouched = useRef(false);
  const [act, setAct] = useState<any>(null);
  const [actErr, setActErr] = useState<string | null>(null);
  const [oracle, setOracle] = useState<any>(null);

  const sp = useSearchParams(); const sideQ = sp.get("side"); const orderQ = sp.get("order"); const listingQ = sp.get("listing"); const exitQ = sp.get("exit");
  const watch = watchStore.use(); const watched = watch.includes(mint);
  const [refetch, setRefetch] = useState(0);
  const [side, setSide] = useState<"long" | "short">(sideQ === "short" ? "short" : "long");
  const [mode, setMode] = useState<"take" | "place">("take");
  const [mOpen, setMOpen] = useState(false);
  const [fixed, setFixed] = useState("");
  const [coll, setColl] = useState("");
  const [limit, setLimit] = useState("");
  const [fundsOpen, setFundsOpen] = useState(false);
  const [dep, setDep] = useState("100"); const [wd, setWd] = useState("50");

  const deployed = !!m;
  // Venue: Spot (read-only Jupiter mainnet quotes) or Derivatives (Counter, devnet). URL ?mode= > saved choice > default.
  const [sel, setSel] = useState<"spot" | "deriv" | null>(null);
  const [saved, setSaved] = useLocal<string>("counter.venue", "");
  const urlMode = sp.get("mode"); useEffect(() => { setSel(null); }, [mint]);
  const venue: "spot" | "deriv" = sel ?? (urlMode === "spot" ? "spot" : urlMode === "deriv" ? "deriv" : !deployed ? "spot" : saved === "spot" ? "spot" : "deriv");
  const pickVenue = (v: "spot" | "deriv") => {
    setSel(v); setSaved(v);
    try { const u = new URL(window.location.href); u.searchParams.set("mode", v); window.history.replaceState(window.history.state, "", u.toString()); } catch {}
  };
  const spotOn = venue === "spot" && loaded;
  const spotQ = useSpot(mint, spotOn, row?.symbol ?? assess?.symbol ?? "");
  const [probe, setProbe] = useState<"checking" | "ok" | "none" | "err">("checking");
  useEffect(() => {
    if (spotOn || !loaded || !tokenMint) return; let dead = false; setProbe("checking");
    fetch(`/api/spot/quote?mint=${mint}&side=buy&quote=USDC&amount=100&slippageBps=100`).then(async (r) => { const j = await r.json().catch(() => ({})); if (!dead) setProbe(r.ok ? "ok" : j.code === "NO_ROUTE" ? "none" : "err"); }).catch(() => !dead && setProbe("err"));
    return () => { dead = true; };
  }, [mint, spotOn, loaded, tokenMint]);
  const spotAvail = spotOn ? (spotQ.q ? "ok" : spotQ.err?.code === "NO_ROUTE" ? "none" : spotQ.err && spotQ.err.code !== "BAD_INPUT" ? "err" : probe === "none" && !spotQ.err ? "checking" : "checking") : probe;
  const loadAssess = useCallback(() => {
    if (assess || assessErr) return;
    fetch(`/api/assess?mint=${mint}`).then((r) => r.json().then((j) => { if (!r.ok) throw new Error(j.error); setAssess(j); })).catch((e) => setAssessErr(e.message));
  }, [mint, assess, assessErr]);
  useEffect(() => { setAssess(null); setAssessErr(null); setOracle(null); }, [mint]); // never show another token's assessment
  useEffect(() => { if (loaded && !deployed) loadAssess(); }, [loaded, deployed, loadAssess]);
  useEffect(() => { if (tab === "dev") loadAssess(); }, [tab, loadAssess]);
  useEffect(() => { setAssess(null); setAssessErr(null); setAct(null); setOracle(null); }, [mint]);
  useEffect(() => { if (loaded && !deployed && tokenMint) fetch(`/api/oracle?mint=${mint}`).then((r) => r.json()).then(setOracle).catch(() => {}); }, [loaded, deployed, mint, tokenMint]);

  const positions = useMemo(() => allPos.filter((p) => mpk && p.account.market.equals(mpk)), [allPos, mpk]);
  const user = useMemo(() => (mpk ? users.find((u) => u.account.market.equals(mpk))?.account ?? null : null), [users, mpk]);

  const pickTab = (t: Tab) => { tabTouched.current = true; setTab(t); };
  const [walletFilter, setWalletFilter] = useState<string | null>(null);
  useEffect(() => { setWalletFilter(null); }, [mint]);

  // activity (trades / oracle tabs)
  useEffect(() => {
    if (!mpk || (tab !== "trades" && tab !== "top" && tab !== "oracle")) return;
    let dead = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const go = () => fetch(`/api/activity?market=${mpk.toBase58()}&limit=100`).then(async (r) => {
      const j = await r.json(); if (!r.ok) throw new Error(j.error);
      if (dead) return;
      // 202 "pending": the server is still reading chain history; keep the loading state and poll again soon
      if (j.pending) { retry = setTimeout(go, 5000); return; }
      setAct(j); setActErr(null);
    }).catch((e) => { if (!dead) setActErr(e.message); });
    go(); const t = setInterval(go, 30000);
    return () => { dead = true; clearInterval(t); if (retry) clearTimeout(retry); };
  }, [mpk?.toBase58(), tab, refetch]); // eslint-disable-line
  // after any transaction settles (confirmed or failed) refresh bottom-panel activity now and again once the indexer catches up
  useEffect(() => {
    if (!activity.length) return; setRefetch((x) => x + 1);
    const t = setTimeout(() => setRefetch((x) => x + 1), 6000); return () => clearTimeout(t);
  }, [activity.length]); // eslint-disable-line

  const L = m ? m.leverageBps / 10000 : 1;
  const p0 = m ? fromPrice(m.price) : 0;
  // public position ledger (opened at / closed at / PnL per trader), from on-chain events + current positions
  const ledger = useMemo(() => (act ? buildLedger(act, positions, m ? BigInt(m.price.toString()) : 0n) : []), [act, positions, m?.price?.toString()]); // eslint-disable-line
  const lastTs = m ? m.lastPriceTs.toNumber() : 0;
  const stale = !!m && (lastTs === 0 || now - lastTs > m.maxStalenessSecs.toNumber());
  const paused = !!m?.paused;
  const restricted = restrictedOf(m);
  const iAmRestricted = !!owner && restricted.includes(owner.toBase58());

  const mOrders = useMemo(() => orders.filter((o) => mpk && o.account.market.equals(mpk)), [orders, mpk]);
  const mListings = useMemo(() => listings.filter((l) => mpk && l.account.market.equals(mpk)), [listings, mpk]);
  const shorts = mOrders.filter((o) => !isLongSide(o.account.side)).sort((a, b) => tu(b.account.remaining) - tu(a.account.remaining));
  const longs = mOrders.filter((o) => isLongSide(o.account.side)).sort((a, b) => tu(b.account.remaining) - tu(a.account.remaining));
  const myOrders = mOrders.filter((o) => owner && o.account.owner.equals(owner));
  const mkOf = useMemo(() => new Map(mk ? [[mk.publicKey.toBase58(), mk]] : []), [mk]);
  const myPos = useMemo(() => positions.map((p) => viewOf(p, owner, mkOf, listings, now)).filter(Boolean) as NonNullable<ReturnType<typeof viewOf>>[], [positions, owner, mkOf, listings, now]);
  const demand = mpk ? demandFor(mpk, orders, listings, listingPos) : null;

  // ---- take planning: aggregate across compatible resting orders, best first
  const collN = Number(coll);
  const free = user ? tu(user.free) : 0;
  const lo = m ? tu(m.minCollateral) : 0, hi = m ? tu(m.maxOrderCollateral) : 0;
  const floor = side === "long" ? p0 * (1 - 1 / L) : p0 * (1 + 1 / L);
  /** On-chain rule: a resting long fills only while oracle <= limit; a resting short only while oracle >= limit; 0 = any. */
  const fillableNow = (o: Acc) => o.account.limitPrice.isZero() || (isLongSide(o.account.side) ? p0 <= fromPrice(o.account.limitPrice) : p0 >= fromPrice(o.account.limitPrice));
  const compatible = useMemo(() => {
    const opp0 = side === "long" ? shorts : longs;
    const opp = orderQ ? [...opp0.filter((o) => o.publicKey.toBase58() === orderQ), ...opp0.filter((o) => o.publicKey.toBase58() !== orderQ)] : opp0; // shared order is the first fill source // taking resting shorts to go long; resting longs to go short
    return opp.filter((o) => {
      if (owner && o.account.owner.equals(owner)) return false;
      const lim = fromPrice(o.account.limitPrice);
      if (o.account.limitPrice.isZero()) return true;
      return isLongSide(o.account.side) ? p0 <= lim : p0 >= lim; // long maker pays up to limit; short maker wants at least limit
    });
  }, [side, shorts, longs, owner, p0, orderQ]);
  const plan = useMemo(() => {
    let left = collN > 0 ? collN : 0; const fills: { ord: Acc; amount: number }[] = [];
    for (const o of compatible) {
      if (left <= 1e-9) break;
      const take = Math.min(left, tu(o.account.remaining));
      if (take < lo - 1e-9) continue;
      fills.push({ ord: o, amount: Math.round(take * USDC) / USDC }); left -= take;
    }
    const exec = fills.reduce((s, f) => s + f.amount, 0);
    return { fills, exec, remaining: Math.max(0, (collN > 0 ? collN : 0) - exec) };
  }, [compatible, collN, lo]);
  const availOpp = compatible.reduce((s, o) => s + tu(o.account.remaining), 0);
  // ?side= preselects the side; open in Post mode when there is no real opposing liquidity to take
  useEffect(() => {
    if (!loaded || !deployed || orderQ || (sideQ !== "long" && sideQ !== "short")) return;
    const k = mint + ":" + sideQ; if (fixed === k) return;
    setFixed(k); setSide(sideQ); setMode(compatible.length ? "take" : "place");
  }, [loaded, deployed, sideQ, mint, compatible.length]); // eslint-disable-line
  // ?order=<pubkey>: preselect Take with the opposite side, size = that order, and highlight it in the book
  const sharedOrder = useMemo(() => (orderQ ? mOrders.find((o) => o.publicKey.toBase58() === orderQ) ?? null : null), [orderQ, mOrders]);
  const [orderDone, setOrderDone] = useState<string | null>(null);
  useEffect(() => {
    if (!orderQ || !loaded || !deployed || orderDone === orderQ) return;
    setOrderDone(orderQ);
    if (sharedOrder) {
      setSide(isLongSide(sharedOrder.account.side) ? "short" : "long"); setMode("take"); setColl(String(tu(sharedOrder.account.remaining)));
      setTimeout(() => document.getElementById("ord-" + orderQ)?.scrollIntoView({ block: "center", behavior: "smooth" }), 300);
    }
  }, [orderQ, loaded, deployed, sharedOrder, orderDone]);
  const [listDone, setListDone] = useState<string | null>(null);
  useEffect(() => {
    if (!listingQ || !loaded || !deployed || listDone === listingQ || !mListings.some((l) => l.publicKey.toBase58() === listingQ)) return;
    setListDone(listingQ); setTimeout(() => document.getElementById("lst-" + listingQ)?.scrollIntoView({ block: "center", behavior: "smooth" }), 300);
  }, [listingQ, loaded, deployed, mListings, listDone]);
  useEffect(() => { if (exitQ) setTab("pos"); }, [exitQ]);

  const sideBlocked = side === "short" && iAmRestricted ? "This wallet is an identified developer; the program rejects any order or fill that makes you short." : null;
  const priceBlocked = paused ? PAUSE_REASON[m?.pauseReason ?? 1] || "Market paused" : stale ? "Reference price is stale; refresh it first." : null;
  const inRange = collN >= lo && collN <= hi;
  const canTake = !!owner && !sideBlocked && !priceBlocked && plan.fills.length > 0 && collN > 0 && collN <= free + 1e-9;
  const canPlace = !!owner && !sideBlocked && inRange && collN <= free + 1e-9;
  const nTx = Math.ceil(plan.fills.length / MAX_FILLS_PER_TX);

  const submit = async () => {
    if (!mpk) return;
    if (mode === "place") {
      const lim = limit.trim() ? Number(limit) : null;
      if (await run(`Post ${side} order`, mpk, (x) => txs.placeOrder(x, mpk, side, collN, lim))) setColl("");
    } else {
      const fills = plan.fills; const pc = m.positionCount.toNumber();
      if (await run(`Take ${side === "long" ? "short" : "long"} orders (${fills.length} fill${fills.length === 1 ? "" : "s"})`, mpk, (x) => txs.fillMany(x, mpk, fills, pc))) setColl("");
    }
  };
  const postRemaining = () => { setColl(String(Math.round(plan.remaining * USDC) / USDC)); setMode("place"); };

  const buyListing = (l: Acc) => {
    const p = listingPos.get(l.account.position.toBase58());
    if (!p || !mpk) return;
    const s = sideName(l.account.side);
    const e = equity(BigInt(p.collateralPerSide.toString()), BigInt(p.entryPrice.toString()), BigInt(m.price.toString()), BigInt(p.leverageBps), s);
    const max = (e * 101n + 99n) / 100n;
    return run(`Buy ${s} position`, mpk, (x) => txs.takeExit(x, mpk, l, max));
  };
  const listingInfo = (l: Acc) => {
    const p = listingPos.get(l.account.position.toBase58());
    const s = sideName(l.account.side);
    if (!p) return { s, cps: 0, e: null as number | null, reason: "Position data loading" };
    const cps = tu(p.collateralPerSide);
    const eB = equity(BigInt(p.collateralPerSide.toString()), BigInt(p.entryPrice.toString()), BigInt(m.price.toString()), BigInt(p.leverageBps), s);
    const e = Number(eB) / USDC;
    const reason = owner && l.account.seller.equals(owner) ? "Your listing" : paused ? "Market paused" : stale ? "Reference price stale" : eB * 4n < BigInt(p.collateralPerSide.toString()) ? "Equity below 25% of collateral" :
      s === "long" && p.lockUntil.toNumber() > now ? "Long is commitment-locked" : s === "short" && iAmRestricted ? "Restricted wallets can't buy short sides" : !owner ? "Connect wallet" :
      e < tu(l.account.minProceeds) ? "Equity below seller's minimum" : null;
    return { s, cps, e, reason };
  };

  if (!tokenMint) return <div className="notice err" style={{ margin: 16 }}>Invalid mint address.</div>;
  if (!loaded) return <div className="hstrip"><Skel w="200px" /></div>;

  const name = row?.name ?? assess?.name ?? short(mint), sym = row?.symbol ?? assess?.symbol ?? "";
  const dem = demand && demand.orders + demand.listings > 0;
  const status = !m ? (row?.screen?.tier ?? "insufficient") : paused ? "paused" : dem ? "executable" : "deployed";
  const spot = row?.priceUsd ?? assess?.assessment?.metrics?.priceUsd ?? null;
  const am = assess?.assessment;
  const conf = m ? m.lastConfBps / 100 : 0;

  const modeHdr = (title: string) => <div className="panel-h"><span className="grow">{title}</span>
    <div className="seg" role="tablist" aria-label="Trade mode"><button role="tab" aria-selected={venue === "spot"} className={venue === "spot" ? "on" : ""} onClick={() => pickVenue("spot")}>Spot</button><button role="tab" aria-selected={venue === "deriv"} className={venue === "deriv" ? "on" : ""} onClick={() => pickVenue("deriv")}>Derivatives</button></div></div>;
  const stat = (l: string, v: React.ReactNode, tip?: string) => <div className="stat"><span className={`l ${tip ? "tip" : ""}`} data-tip={tip}>{l}</span><span className="v num">{v}</span></div>;
  const ageS = lastTs ? now - lastTs : null;
  const h24 = row?.change.h24;
  return (
    <div className="term">
      <div className="hstrip">
        {deployed ? (
          <div className="mdrop">
            <button className="btn ghost" style={{ height: 36, padding: "0 6px", gap: 8 }} aria-haspopup="listbox" aria-expanded={mOpen} onClick={() => setMOpen(!mOpen)}>
              <TokenImg url={row?.imageUrl} size={24} /><span style={{ fontSize: 15, fontWeight: 600 }}>{sym || name}</span><ChevronDown size={14} className="muted" />
            </button>
            {mOpen && <div className="sdrop" role="listbox" onMouseLeave={() => setMOpen(false)}>
              {markets.map((x) => { const mt = x.account.tokenMint.toBase58(); const r = mRows.get(mt); return (
                <a key={mt} href={`/trade/${mt}`} className={mt === mint ? "on" : ""} role="option" aria-selected={mt === mint} onClick={(e) => { e.preventDefault(); setMOpen(false); router.push(`/trade/${mt}`); }}>
                  <TokenImg url={r?.imageUrl} size={20} /><b style={{ fontWeight: 600 }}>{r?.symbol ?? short(mt)}</b><span className="muted">{r?.name}</span></a>); })}
            </div>}
          </div>
        ) : <div className="row"><TokenImg url={row?.imageUrl} size={24} /><span style={{ fontSize: 15, fontWeight: 600 }}>{sym || name}</span></div>}
        <button className={`star ${watched ? "on" : ""}`} aria-pressed={watched} aria-label={watched ? "Remove from watchlist" : "Add to watchlist"} title={watched ? "Remove from watchlist" : "Watch: notify me about new orders on this market"} onClick={() => toggleWatch(mint)}><Star size={14} fill={watched ? "currentColor" : "none"} /></button>
        {deployed && <CopyLink mint={mint} label="Copy market link" />}
        <div className="stat"><span className={`bigprice num ${m ? "tip" : ""}`} data-tip={m ? `On-chain reference price (oracle): ${m.lastSources} pool${m.lastSources === 1 ? "" : "s"}, ±${conf.toFixed(1)}%. Counter fills at this price.` : undefined}>{fmtPrice(m ? p0 : spot)}</span><span className="l">{m ? "Reference" : "Spot"}</span></div>
        {stat("24h", <span className={h24 == null ? "" : h24 >= 0 ? "long" : "short"}>{fmtPct(h24)}</span>)}
        {m && stat("Spot", <span className="t2">{fmtPrice(spot)}</span>, "CoinGecko spot price (deepest DEX pool)")}
        {stat(row?.marketCapUsd == null && row?.fdvUsd != null ? "FDV" : "Mkt cap", compactUsd(row?.marketCapUsd ?? row?.fdvUsd), "Circulating market cap; FDV when circulating is unavailable")}
        {stat("Liquidity", compactUsd(row?.liquidityUsd), "DEX pool liquidity")}
        {m && stat("Open interest", `${fmtAmt(tu(m.longOpenInterest))} / side`, "Matched test-USDC collateral per side")}
        {m && <div className="stat"><span className="l">Oracle</span><span className="v row" style={{ gap: 4 }}>
          <span className={stale ? "amber" : "t2"}>{ageS == null ? "never" : ago(lastTs, now)}{stale ? " · stale" : ""}</span>
          <button className="btn icon ghost" title="Refresh oracle price (keeper posts the latest aggregate)" aria-label="Refresh oracle price" disabled={busy} onClick={() => run("Refresh price", mpk!, async () => sigsOf(await post("/api/push-price", { mint })), false)}><RefreshCw size={12} /></button></span></div>}
        {m && <button className="btn ghost" style={{ height: 36 }} title={`${restricted.length} identified developer wallet${restricted.length === 1 ? "" : "s"} cannot take short exposure. Click for details.`} aria-label="Developer restrictions" onClick={() => { setTab("dev"); document.getElementById("btabs")?.scrollIntoView({ behavior: "smooth" }); }}>
          <ShieldAlert size={14} className={restricted.length ? "amber" : "muted"} /><span className="num">{restricted.length}</span></button>}
        <span className="grow" />
        <span className="small row" style={{ gap: 10 }}>
          <span className="tip r" data-tip="Spot availability from a small mainnet Jupiter probe quote. Read-only; mainnet execution is not enabled on Counter."><span className="muted">Spot · Jupiter </span><b className={spotAvail === "ok" ? "long" : spotAvail === "checking" ? "t2" : "amber"} style={{ fontWeight: 600 }}>{spotAvail === "ok" ? "Available" : spotAvail === "none" ? "No route" : spotAvail === "err" ? "Unavailable" : "Checking…"}</b></span>
          <span className="tip r" data-tip="Counter derivatives (devnet, test-USDC): Listed = market deployed; Candidate = passes eligibility, not deployed; otherwise not eligible."><span className="muted">Derivatives · Counter </span><b style={{ fontWeight: 600 }} className={m ? "long" : status === "eligible" ? "t2" : "amber"}>{m ? "Listed" : status === "eligible" ? "Candidate" : status === "insufficient" ? "Unknown" : "Not eligible"}</b></span>
        </span>
        {m && <span className="muted small" title="Leverage fixed per market">{L.toFixed(1)}×</span>}
      </div>
      {orderQ && deployed && !sharedOrder && <div className="notice" style={{ margin: 8 }}>The shared order is no longer on the book (filled or cancelled).</div>}
      {orderQ && sharedOrder && !fillableNow(sharedOrder) && <div className="notice warn" style={{ margin: 8 }}>The shared order is not fillable at the current reference price ({fmtPrice(p0)}) because of its limit; the program will not fill it now.</div>}
      {paused && <div className="notice warn" style={{ margin: 8 }}>{PAUSE_REASON[m.pauseReason] || "Market paused"}. New orders, fills and exits are blocked until the price recovers or an admin resumes.</div>}

      <div className="mrow">
        <Chart mint={mint} refPrice={m ? p0 : null} />
        {venue === "spot" ? (<>
          <SpotBook s={spotQ} />
          <div>{modeHdr("Spot trade")}<SpotPanel s={spotQ} /></div>
        </>) : deployed ? (<>
          <div className="book">
            <div className="panel-h" style={{ color: "var(--text)" }}>Order book{dataTs > 0 && <span className={`small ${now * 1000 - dataTs > 30_000 ? "amber" : "t2"}`} style={{ marginLeft: 8, fontWeight: 400, }}>{now * 1000 - dataTs > 30_000 ? `${Math.round((now * 1000 - dataTs) / 1000)}s old (RPC delayed)` : "live"}</span>}</div>
            <div className="hd"><span>Size</span><span className="right tip r" data-tip="Limit (oracle) price, enforced on-chain at fill time. A long fills only while the reference price ≤ limit; a short only while it ≥ limit.">Limit (oracle)</span><span className="right">Maker</span><span /></div>
            <div className="small muted" style={{ padding: "4px 12px 2px" }}>Shorts · resting</div>
            {shorts.length ? shorts.map((o) => bookRow(o, "short")) : <div className="muted small" style={{ padding: "2px 12px" }}>none</div>}
            <div className="mid"><span className="num">{fmtPrice(p0)}</span><span className="muted small">reference</span></div>
            <div className="small muted" style={{ padding: "4px 12px 2px" }}>Longs · resting</div>
            {longs.length ? longs.map((o) => bookRow(o, "long")) : <div className="muted small" style={{ padding: "2px 12px" }}>none</div>}
            {!mOrders.length && <div className="empty" style={{ padding: 12 }}>No resting orders. Post the first long or short.</div>}
            <div className="subtle-h" style={{ borderTop: "1px solid var(--border)", marginTop: 6 }}>Positions for sale</div>
            {mListings.length ? <table className="t compact" style={{ fontSize: 11 }}><thead><tr><th>Side</th><th className="right">C</th><th className="right">Price (equity)</th><th className="right">Min</th><th></th><th></th></tr></thead><tbody>
              {mListings.map((l) => { const i = listingInfo(l); return (
                <tr key={l.publicKey.toBase58()} id={"lst-" + l.publicKey.toBase58()} className={listingQ === l.publicKey.toBase58() ? "hl" : ""}><td className={i.s}>{i.s === "long" ? "Long" : "Short"}</td><td className="right num">{fmtAmt(i.cps)}</td>
                  <td className="right num">{i.e == null ? "—" : fmtAmt(i.e)}</td><td className="right num">{l.account.minProceeds.isZero() ? "—" : fmtAmt(tu(l.account.minProceeds))}</td>
                  <td className="right"><span className="tip r" data-tip={i.reason ?? `Pay current equity (max ${i.e == null ? "—" : fmtAmt(i.e * 1.01)} with 1% slippage); take over the ${i.s} with original terms.`}><button className={`btn sm ${listingQ === l.publicKey.toBase58() && !i.reason ? "long" : ""}`} disabled={busy || !!i.reason} onClick={() => buyListing(l)}>Buy</button></span></td><td><CopyLink mint={mint} params={{ side: i.s, listing: l.publicKey.toBase58() }} /></td></tr>); })}</tbody></table>
              : <div className="muted small" style={{ padding: "2px 12px 10px" }}>None. Holders can list a side to exit at the current mark.</div>}
          </div>
          <div>
            {modeHdr("Derivatives · Devnet test-USDC")}
            <div className="panel-b">
              <div className="sidetog"><button className={`long ${side === "long" ? "on" : ""}`} onClick={() => setSide("long")}>Long</button><button className={`short ${side === "short" ? "on" : ""}`} onClick={() => setSide("short")}>Short</button></div>
              <div className="seg" style={{ marginTop: 10 }}><button className={mode === "take" ? "on" : ""} onClick={() => setMode("take")}>Take</button><button className={mode === "place" ? "on" : ""} onClick={() => setMode("place")}>Post order</button></div>
              {sideBlocked && <div className="notice warn" style={{ marginTop: 12 }}>{sideBlocked}</div>}
              {priceBlocked && mode === "take" && <div className="notice warn" style={{ marginTop: 12 }}>{priceBlocked}</div>}
              <div className="field"><label htmlFor="amt">Amount · collateral (test-USDC)</label>
                <div className="inwrap"><input id="amt" inputMode="decimal" value={coll} onChange={(e) => setColl(e.target.value)} placeholder="0.00" />
                  <button className="btn sm max" onClick={() => setColl(String(Math.floor(Math.min(free, mode === "place" ? hi : Math.max(availOpp, 0) || free) * 1e6) / 1e6))}>Max</button></div></div>
              {mode === "place" && availOpp <= 0 && <div className="muted small" style={{ marginTop: 8 }}>No {side === "long" ? "short" : "long"} orders to take: your {side} order will rest until matched.</div>}
              {mode === "place" && <div className="field"><label htmlFor="lim" className="tip" data-tip={side === "long" ? "Your long fills only while the on-chain reference price ≤ limit; enforced by the program at fill time. Blank = any price." : "Your short fills only while the on-chain reference price ≥ limit; enforced by the program at fill time. Blank = any price."}>Limit (oracle) price, USD · optional <Info size={11} style={{ verticalAlign: "-1px" }} /></label><input id="lim" inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder={side === "long" ? "fills only if oracle ≤ limit" : "fills only if oracle ≥ limit"} />
                <div className="muted small" style={{ marginTop: 4 }}>{side === "long" ? "Long fills only while the oracle ≤ limit" : "Short fills only while the oracle ≥ limit"}. Enforced on-chain; reference now {fmtPrice(p0)}.{limit.trim() && Number(limit) > 0 && (side === "long" ? p0 > Number(limit) : p0 < Number(limit)) ? <span className="amber"> Not fillable at the current price; it will rest.</span> : null}</div></div>}

              {mode === "take" && <div style={{ marginTop: 12 }}>
                {availOpp <= 0 ? <div className="notice">No {side === "long" ? "short" : "long"} orders to take. <button className="btn sm" style={{ marginLeft: 6 }} onClick={() => setMode("place")}>Post {side} order</button></div>
                  : collN > 0 ? <>
                    <div className="kv"><span>Executable now</span><span className="num"><b>{fmtAmt(plan.exec, 6)}</b> test-USDC</span></div>
                    {plan.remaining > 1e-9 && <div className="kv"><span>Remaining</span><span className="num amber">{fmtAmt(plan.remaining, 6)} would need a resting order</span></div>}
                    {plan.fills.map((f, i) => <div key={i} className="kv small"><span className="muted">Fill {i + 1} · {short(f.ord.account.owner.toBase58())}</span><span className="num">{fmtAmt(f.amount, 6)}</span></div>)}
                    {plan.fills.length > 0 && <div className="muted small">{plan.fills.length} fill{plan.fills.length === 1 ? "" : "s"} in {nTx} transaction{nTx === 1 ? "" : "s"} (max {MAX_FILLS_PER_TX} per tx). Executes at the on-chain reference price.</div>}
                    {plan.remaining > 1e-9 && plan.exec > 0 && <button className="btn sm" style={{ marginTop: 6 }} onClick={postRemaining}>Post remaining as order</button>}
                    {plan.exec === 0 && <div className="notice warn" style={{ marginTop: 6 }}>No compatible order at this size or reference price. <button className="btn sm" onClick={postRemaining}>Post as order</button></div>}
                  </> : <div className="muted small">Available to take: <b className="num">{fmtAmt(availOpp)}</b> test-USDC across {compatible.length} resting {side === "long" ? "short" : "long"} order{compatible.length === 1 ? "" : "s"}. Enter an amount.</div>}
              </div>}

              <div style={{ marginTop: 12 }}>
                <div className="kv"><span>Available</span><span className="num">{fmtAmt(free, 4)}</span></div>
                <div className="kv"><span className="tip" data-tip="Your side can lose at most its collateral.">Max loss</span><span className="num">{fmtAmt(Math.max(collN, 0), 4)}</span></div>
                <div className="kv"><span className="tip" data-tip="Both sides escrow equal collateral C; payout is bounded to 0 to 2C.">Max payout</span><span className="num">{fmtAmt(2 * Math.max(collN, 0), 4)}</span></div>
                <div className="kv"><span className="tip" data-tip="Price at which your side's payout reaches zero.">Payout floor</span><span className="num">{fmtPrice(floor)}</span></div>
                <div className="kv"><span className="tip" data-tip={`Collateral required ${fmtAmt(Math.max(mode === "take" ? plan.exec : collN, 0), 6)} test-USDC. Order size ${fmtAmt(lo)} to ${fmtAmt(hi)}.`}>Required</span><span className="num">{fmtAmt(Math.max(mode === "take" ? plan.exec : collN, 0), 4)}</span></div>
              </div>
              <button className={`btn block ${side}`} style={{ marginTop: 10 }} disabled={busy || !owner || (mode === "take" ? !canTake : !canPlace)} onClick={submit}>
                {!owner ? "Connect wallet" : mode === "take" ? `Take as ${side}` : `Post ${side} order`}</button>
              {owner && collN > free + 1e-9 && <div className="muted small" style={{ marginTop: 6 }}>Needs {fmtAmt(collN - free, 6)} more free collateral. Open Funds below to deposit.</div>}
              {mode === "place" && collN > 0 && !inRange && <div className="muted small" style={{ marginTop: 6 }}>Order size must be within {fmtAmt(lo)} to {fmtAmt(hi)}.</div>}
              <div className="row" style={{ marginTop: 10, justifyContent: "space-between" }}>
                <button className="btn sm ghost" onClick={() => setFundsOpen(!fundsOpen)}>{fundsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Funds</button>
                <span className="tip r" data-tip="Peer-to-peer: the protocol supplies no liquidity, so posted orders rest until another trader takes the other side. Each side escrows equal collateral C; payout is bounded to 0 to 2C. No funding, no liquidation engine, no fees. You can exit by selling your side at the mark."><Info size={14} className="muted" /></span>
              </div>
              {fundsOpen && <div className="stack" style={{ marginTop: 8 }}>
                <div className="kv"><span>Free / locked (escrow)</span><span className="num">{fmtAmt(free, 6)} / {user ? fmtAmt(tu(user.locked), 6) : "0"}</span></div>
                <button className="btn" disabled={busy || !owner} onClick={() => run("Faucet", mpk!, async (c: any) => { const j = await post("/api/faucet", { owner: owner!.toBase58() }); return [await c.sendPrepared(j.tx, j.lastValidBlockHeight)]; }, false)}>Faucet (test-USDC, no value)</button>
                <div className="row"><input value={dep} onChange={(e) => setDep(e.target.value)} /><button className="btn" disabled={busy || !owner || !(Number(dep) > 0)} onClick={() => run("Deposit", mpk!, (x) => txs.deposit(x, mpk!, Number(dep)))}>Deposit</button></div>
                <div className="row"><input value={wd} onChange={(e) => setWd(e.target.value)} /><button className="btn" disabled={busy || !owner || !(Number(wd) > 0)} onClick={() => run("Withdraw", mpk!, (x) => txs.withdraw(x, mpk!, Number(wd)))}>Withdraw</button></div>
              </div>}
            </div>
          </div>
        </>) : (<>
          <div className="book">
            <div className="panel-h" style={{ color: "var(--text)" }}>Order book</div>
            <div className="hd"><span>Size</span><span className="right">Limit</span><span className="right">Maker</span></div>
            <div className="small muted" style={{ padding: "4px 12px 2px" }}>Shorts · resting</div>
            <div className="muted small" style={{ padding: "2px 12px" }}>none</div>
            <div className="mid"><span className="num">{fmtPrice(row?.priceUsd ?? null)}</span><span className="muted small">spot</span></div>
            <div className="small muted" style={{ padding: "4px 12px 2px" }}>Longs · resting</div>
            <div className="muted small" style={{ padding: "2px 12px" }}>none</div>
            <div className="muted small" style={{ padding: "10px 12px" }}>No Counter market for this token yet. Once activated, resting long and short orders appear here.</div>
          </div>
          <div>
            {modeHdr(!am ? "Market activation" : am.eligible ? "Ready to activate" : "Can't activate yet")}
            <div className="panel-b stack">
                            {assessErr && <div className="notice err">Assessment failed: {assessErr} <button className="btn sm" style={{ marginLeft: 8 }} onClick={() => setAssessErr(null)}>Retry</button></div>}
              {!am && !assessErr && <div className="muted">Running full assessment…</div>}
              {am && <>
                {am.eligible && am.limits && (cfg.createMarketEnabled
                  ? <button className="btn block long" disabled={busy} onClick={() => run("Create market", null, async () => sigsOf(await post("/api/create-market", { mint })), false)}>{busy ? "Activating…" : "Activate market"}</button>
                  : <div className="notice">Market creation is disabled on this deployment.</div>)}
                <div><b className={am.eligible ? "long" : "short"}>{am.eligible ? "Eligible" : "Not eligible"}</b> <span className="muted small" title="Full live assessment. Eligibility is not a safety rating and does not mean a counterparty exists.">· live assessment</span></div>
                {!am.eligible && <div className="muted small">This token fails the live checks below, so a market can't be created right now. Checks re-run each time the page loads.</div>}
                {am.reasons?.map((r: string) => <div key={r} className="notice err">{r}</div>)}
                {am.warnings?.map((r: string) => <div key={r} className="notice warn">{r}</div>)}
                <div>
                  <div className="kv"><span>Daily volatility</span><span className="num">{am.metrics?.dailyVol == null ? "—" : (am.metrics.dailyVol * 100).toFixed(1) + "%"}</span></div>
                  <div className="kv"><span>Pools</span><span className="num">{am.metrics?.poolCount ?? "—"}</span></div>
                  <div className="kv"><span>24h volume</span><span className="num">{compactUsd(am.metrics?.volume24hUsd)}</span></div>
                  {oracle && <div className="kv"><span>Oracle aggregate</span><span className="num">{oracle.ok ? `${fmtPrice(oracle.priceUsd)} · ${oracle.independentPools} pool${oracle.independentPools === 1 ? "" : "s"} · ±${((oracle.divergenceBps ?? 0) / 100).toFixed(1)}%` : <span className="amber">refused: {oracle.reason}</span>}</span></div>}
                </div>
                {am.limits && <div className="muted small">Market limits: leverage {am.limits.leverageBps / 10000}×, min {am.limits.minCollateralUsdc} / max order {am.limits.maxOrderCollateralUsdc} / max OI {am.limits.maxOpenInterestUsdc} test-USDC, max staleness {am.limits.maxStalenessSecs}s.</div>}
                {row?.screen && <div className="fgrid" style={{ padding: 0 }}>{row.screen.factors.map((f) => <div key={f.key} className="f"><b className={f.status}>{f.status}</b> · {f.label}: <span className="t2">{String(f.value)}</span></div>)}</div>}
                {am.eligible && am.limits && <div className="muted small">Activation is keeper-signed after the server re-runs this assessment. Then post the first long or short order.</div>}
              </>}
            </div>
          </div>
        </>)}
      </div>

      {deployed && (
        <div className="btabs" id="btabs">
          <div className="tabs" style={{ padding: "0 8px", overflowX: "auto" }}>
            <button className={tab === "trades" ? "on" : ""} onClick={() => pickTab("trades")}>Trades</button>
            <button className={tab === "pos" ? "on" : ""} onClick={() => pickTab("pos")}>Positions{owner ? ` ${myPos.length}` : ""}</button>
            <button className={tab === "top" ? "on" : ""} onClick={() => pickTab("top")}>Top Traders</button>
            <button className={tab === "ord" ? "on" : ""} onClick={() => pickTab("ord")}>Open orders{owner ? ` ${myOrders.length}` : ""}</button>
            <button className={tab === "dev" ? "on" : ""} onClick={() => pickTab("dev")}>Developers</button>
            <button className={tab === "oracle" ? "on" : ""} onClick={() => pickTab("oracle")}>Oracle</button>
            <button className={tab === "act" ? "on" : ""} onClick={() => pickTab("act")}>Activity</button>
          </div>
          <div style={{ overflow: "auto", minHeight: 120 }}>
            {tab === "pos" && (!owner ? <div className="empty">Connect a wallet to see your positions.</div> : <PositionsTable rows={myPos} autoExit={exitQ} symOf={() => sym || name} />)}
            {tab === "ord" && (!owner ? <div className="empty">Connect a wallet to see your orders.</div> :
              <table className="t compact"><thead><tr><th>Side</th><th className="right">Remaining</th><th className="right">Original</th><th className="right">Limit (oracle)</th><th>Status</th><th></th></tr></thead>
                <tbody>{myOrders.map((o) => <tr key={o.publicKey.toBase58()}><td className={sideName(o.account.side)}>{isLongSide(o.account.side) ? "Long" : "Short"}</td>
                  <td className="right num">{fmtAmt(tu(o.account.remaining), 6)}</td><td className="right num">{fmtAmt(tu(o.account.collateral), 6)}</td>
                  <td className="right num">{o.account.limitPrice.isZero() ? "Any" : fmtPrice(fromPrice(o.account.limitPrice))}</td>
                  <td className="small">{fillableNow(o) ? <span className="muted">Resting</span> : <span className="amber">Not fillable at current price</span>}</td>
                  <td className="right"><button className="btn sm" disabled={busy} onClick={() => run("Cancel order", mpk!, (x) => txs.cancelOrder(x, mpk!, o.publicKey))}>Cancel</button></td></tr>)}
                  {!myOrders.length && <tr><td colSpan={6}><div className="empty">No open orders.</div></td></tr>}</tbody></table>)}
            {tab === "trades" && (actErr ? <div className="notice err" style={{ margin: 12 }}>Could not load activity: {actErr}</div> : !act ? <div className="empty">Loading on-chain trades…</div> :
              <LedgerTable legs={ledger} owner={owner?.toBase58() ?? null} refPrice={m ? BigInt(m.price.toString()) : 0n} filter={walletFilter} onFilter={setWalletFilter} />)}
            {tab === "top" && (actErr ? <div className="notice err" style={{ margin: 12 }}>Could not load activity: {actErr}</div> : !act ? <div className="empty">Loading traders…</div> :
              <TopTraders legs={ledger} owner={owner?.toBase58() ?? null} onFilter={(w) => { setWalletFilter(w); pickTab("trades"); }} />)}
            {tab === "oracle" && (actErr ? <div className="notice err" style={{ margin: 12 }}>Could not load activity: {actErr}</div> : !act ? <div className="empty">Loading oracle history…</div> :
              <table className="t compact"><thead><tr><th>Time</th><th className="right">Price</th><th className="right">Sources</th><th className="right">Divergence</th><th>Tx</th></tr></thead>
                <tbody>{act.priceUpdates.map((u: any, i: number) => <tr key={i}><td className="muted">{ago(u.blockTime, now)}</td><td className="right num">{fmtPrice(fromPrice(BigInt(u.price)))}</td><td className="right num">{u.sources}</td><td className="right num">±{(u.confBps / 100).toFixed(2)}%</td><td>{txLink(u.sig)}</td></tr>)}
                  {!act.priceUpdates.length && <tr><td colSpan={5}><div className="empty">No price updates in recent transactions.</div></td></tr>}</tbody></table>)}
            {tab === "dev" && devTab()}
            {tab === "act" && <>
              <div className="muted small" style={{ padding: "8px 12px" }}>This session: transactions submitted from this browser only.</div>
              <table className="t compact"><tbody>{activity.filter((a) => a.market === mpk?.toBase58()).map((a, i) => <tr key={i}>
                <td className="muted">{new Date(a.ts).toLocaleTimeString()}</td><td>{a.label}</td><td className={a.ok ? "long" : "short"}>{a.ok ? "Confirmed" : a.error}</td>
                <td className="right">{a.sigs.map((s) => <span key={s} style={{ marginLeft: 6 }}>{txLink(s)}</span>)}</td></tr>)}
                {!activity.some((a) => a.market === mpk?.toBase58()) && <tr><td><div className="empty">No transactions yet this session.</div></td></tr>}</tbody></table></>}
          </div>
        </div>
      )}
    </div>
  );

  function txLink(s: string) { return <a href={explorerTx(s)} target="_blank" rel="noreferrer" className="mono">{s.slice(0, 8)}… <ExternalLink size={11} style={{ verticalAlign: "-1px" }} /></a>; }

  function devTab() {
    const lockedLongs = (a: string) => positions.filter((p) => p.account.longOwner.toBase58() === a && p.account.lockUntil.toNumber() > now);
    return (
      <div className="stack" style={{ padding: 12 }}>
        <div className="notice warn"><Info size={12} style={{ verticalAlign: "-2px" }} /> Identification is address-based and heuristic. The program blocks listed wallets from short exposure (placing, taking or buying shorts); they can long, buy longs and close longs unless locked. An anonymous or unidentified wallet can circumvent this, so it does not mean all developers are blocked.</div>
        {assessErr && <div className="notice err">Evidence unavailable: {assessErr}</div>}
        {!restricted.length && <div className="empty">No restricted wallets configured for this market.</div>}
        {restricted.length > 0 && <table className="t compact"><thead><tr><th>Wallet</th><th>Restricted</th><th>Evidence</th><th className="right">Open long exposure</th><th className="right">Resting long orders</th><th className="right">Committed collateral</th><th>Lock expiry</th></tr></thead><tbody>
          {restricted.map((a) => {
            const d = assess?.developers?.find((x: any) => x.address === a);
            const exp = positions.filter((p) => p.account.longOwner.toBase58() === a).reduce((s, p) => s + tu(p.account.collateralPerSide), 0);
            const rest = mOrders.filter((o) => o.account.owner.toBase58() === a && isLongSide(o.account.side)).reduce((s, o) => s + tu(o.account.remaining), 0);
            const lk = lockedLongs(a); const lc = lk.reduce((s, p) => s + tu(p.account.collateralPerSide), 0); const until = Math.max(0, ...lk.map((p) => p.account.lockUntil.toNumber()));
            return <tr key={a}><td className="mono"><a href={`https://explorer.solana.com/address/${a}?cluster=devnet`} target="_blank" rel="noreferrer">{short(a)}</a></td><td className="long">✓</td>
              <td style={{ whiteSpace: "normal", maxWidth: 360 }}>{d ? <><span className="t2">{d.role} · {d.confidence}</span><div className="muted small">{d.evidence}</div></> : assess ? <span className="muted">No evidence in current assessment</span> : <span className="muted">Loading…</span>}</td>
              <td className="right num">{fmtAmt(exp)}</td><td className="right num">{fmtAmt(rest)}</td><td className="right num">{fmtAmt(lc)}</td>
              <td>{until ? <span className="badge watch">Committed until {new Date(until * 1000).toLocaleDateString()}</span> : <span className="muted">none</span>}</td></tr>; })}
        </tbody></table>}
        {assess?.devNotes?.map((n: string) => <div key={n} className="muted small">{n}</div>)}
      </div>);
  }

  function bookRow(o: Acc, s: "long" | "short") {
    const k = o.publicKey.toBase58(); const mine = !!owner && o.account.owner.equals(owner); const fillable = fillableNow(o);
    return (
      <div key={k} id={"ord-" + k} className={`r ${orderQ === k ? "hl" : ""} ${fillable ? "" : "dim"}`} style={{ cursor: mine ? "default" : "pointer" }} onClick={() => { if (!mine) { setSide(s === "long" ? "short" : "long"); setMode("take"); setColl(String(tu(o.account.remaining))); } }} title={mine ? "Your order" : fillable ? "Click to take this order" : `Not fillable at current price: ${s === "long" ? "long fills only while oracle ≤ limit" : "short fills only while oracle ≥ limit"}`}>
        <span className={`num ${s}`}>{fmtAmt(tu(o.account.remaining), 4)}</span>
        <span className="right num">{o.account.limitPrice.isZero() ? "Any" : fmtPrice(fromPrice(o.account.limitPrice))}{!fillable && <span className="amber small tip r" data-tip="The oracle is beyond this order's limit; the program will not fill it at the current price."> · not fillable</span>}</span>
        <span className="right mono">{mine ? "You" : short(o.account.owner.toBase58())}</span>
        <span className="right"><CopyLink mint={mint} params={{ side: s, order: k }} /></span>
      </div>);
  }
}
