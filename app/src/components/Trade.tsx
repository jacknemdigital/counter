"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { ChevronDown, ChevronRight, Users, RefreshCw, Info, ExternalLink } from "lucide-react";
import Chart from "./Chart";
import { useCounter, Acc, sigsOf } from "./CounterProvider";
import { StatusBadge, TokenImg, Dialog } from "./ui";
import { txs } from "../lib/tx";
import { fromPrice, payouts, USDC, explorerTx } from "../lib/client";
import { compactUsd, fmtPrice, fmtPct, fmtAmt, short, ago } from "../lib/format";

const tu = (n: any) => Number(n.toString()) / USDC;
const isLongSide = (s: any) => "long" in s;

export default function Trade({ mint }: { mint: string }) {
  const c = useCounter();
  const { owner, markets, orders, program, P, usdcMint, now, run, post, busy, activity, loaded } = c;
  const tokenMint = useMemo(() => { try { return new PublicKey(mint); } catch { return null; } }, [mint]);
  const mk = useMemo(() => markets.find((m) => m.account.tokenMint.toBase58() === mint) as Acc | undefined, [markets, mint]);
  const m = mk?.account; const mpk = mk?.publicKey;
  const [row, setRow] = useState<any>(null);
  const [assess, setAssess] = useState<any>(null);
  const [assessErr, setAssessErr] = useState<string | null>(null);
  const [positions, setPositions] = useState<Acc[]>([]);
  const [user, setUser] = useState<any>(null);
  const [cfg, setCfg] = useState(false);
  const [devOpen, setDevOpen] = useState(false);
  const [tab, setTab] = useState<"pos" | "ord" | "act">("pos");

  const [side, setSide] = useState<"long" | "short">("long");
  const [mode, setMode] = useState<"take" | "place">("place");
  const [coll, setColl] = useState("");
  const [limit, setLimit] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [fundsOpen, setFundsOpen] = useState(false);
  const [dep, setDep] = useState("100"); const [wd, setWd] = useState("50");

  useEffect(() => { fetch("/api/config").then((r) => r.json()).then((j) => setCfg(!!j.createMarketEnabled)).catch(() => {}); }, []);
  useEffect(() => { fetch(`/api/tokens?mints=${mint}`).then((r) => r.json()).then((j) => setRow(j.rows?.[0] ?? null)).catch(() => {}); }, [mint]);
  const loadAssess = useCallback(() => {
    if (assess) return;
    fetch(`/api/assess?mint=${mint}`).then((r) => r.json().then((j) => { if (!r.ok) throw new Error(j.error); setAssess(j); })).catch((e) => setAssessErr(e.message));
  }, [mint, assess]);
  const deployed = !!m;
  useEffect(() => { if (loaded && !deployed) loadAssess(); }, [loaded, deployed, loadAssess]);

  const loadChain = useCallback(async () => {
    if (!mpk) return;
    try {
      const f = [{ memcmp: { offset: 8, bytes: mpk.toBase58() } }];
      setPositions((await program.account.position.all(f)) as any);
      setUser(owner ? await program.account.userAccount.fetchNullable(P.user(mpk, owner)) : null);
    } catch {}
  }, [mpk?.toBase58(), program, owner, P]); // eslint-disable-line
  useEffect(() => { loadChain(); }, [loadChain, orders]);

  const L = m ? m.leverageBps / 10000 : 1;
  const p0 = m ? fromPrice(m.price) : 0;
  const age = m ? now - m.lastPriceTs.toNumber() : 0;
  const stale = !!m && (m.lastPriceTs.toNumber() === 0 || age > m.maxStalenessSecs.toNumber());
  const restricted: string[] = m ? m.restrictedCount ? m.restricted.slice(0, m.restrictedCount).map((k: PublicKey) => k.toBase58()) : [] : [];
  const iAmRestricted = !!owner && restricted.includes(owner.toBase58());

  const mOrders = useMemo(() => orders.filter((o) => mpk && o.account.market.equals(mpk)), [orders, mpk]);
  const shorts = mOrders.filter((o) => !isLongSide(o.account.side)).sort((a, b) => tu(b.account.remaining) - tu(a.account.remaining));
  const longs = mOrders.filter((o) => isLongSide(o.account.side)).sort((a, b) => tu(b.account.remaining) - tu(a.account.remaining));
  const pickedOrd = mOrders.find((o) => o.publicKey.toBase58() === picked);

  const pickOrder = (o: Acc) => {
    const k = o.publicKey.toBase58(); setPicked(k); setMode("take");
    setSide(isLongSide(o.account.side) ? "short" : "long"); setColl(String(tu(o.account.remaining)));
  };
  useEffect(() => { if (mode === "take" && pickedOrd && (isLongSide(pickedOrd.account.side) ? "short" : "long") !== side) { setPicked(null); setColl(""); } }, [side]); // eslint-disable-line

  const collN = Number(coll);
  const free = user ? tu(user.free) : 0;
  const lo = m ? tu(m.minCollateral) : 0, hi = m ? tu(m.maxOrderCollateral) : 0;
  const floor = side === "long" ? p0 * (1 - 1 / L) : p0 * (1 + 1 / L);
  const needWallet = !owner;
  const valid = collN > 0 && (!m || (collN >= lo && collN <= hi)) && (mode === "place" || (pickedOrd && collN <= tu(pickedOrd.account.remaining)));
  const submit = async () => {
    if (!mpk) return;
    if (mode === "place") {
      const lim = limit.trim() ? Number(limit) : null;
      if (await run(`Place ${side} order`, mpk, (x) => txs.placeOrder(x, mpk, side, collN, lim))) setColl("");
    } else if (pickedOrd) {
      if (await run(`Take ${isLongSide(pickedOrd.account.side) ? "long" : "short"} order`, mpk, (x) => txs.fillOrder(x, mpk, pickedOrd as any, collN))) { setPicked(null); setColl(""); }
    }
  };

  // positions
  const est = (p: Acc) => (m && m.price.gtn(0) ? payouts(BigInt(p.account.collateralPerSide.toString()), BigInt(p.account.entryPrice.toString()), BigInt(m.price.toString()), BigInt(p.account.leverageBps)) : null);
  const myPos = positions.filter((p) => owner && (p.account.longOwner.equals(owner) || p.account.shortOwner.equals(owner)));
  const exhaustedOthers = positions.filter((p) => { const e = est(p); return e && (e[0] === 0n || e[1] === 0n) && !myPos.includes(p); });
  const myOrders = mOrders.filter((o) => owner && o.account.owner.equals(owner));
  const devExposure = (addr: string) => positions.filter((p) => p.account.longOwner.toBase58() === addr).reduce((s, p) => s + tu(p.account.collateralPerSide), 0);

  const posRow = (p: Acc, mine: boolean) => {
    const a = p.account; const e = est(p); const isLong = !!owner && a.longOwner.equals(owner);
    const cps = tu(a.collateralPerSide); const pay = e ? Number(isLong ? e[0] : e[1]) / USDC : null;
    const exhausted = e && (e[0] === 0n || e[1] === 0n);
    return (
      <tr key={p.publicKey.toBase58()}>
        <td className="muted">#{a.id.toString()}</td>
        <td className={isLong ? "long" : "short"}>{mine ? (isLong ? "Long" : "Short") : "—"}{mine && isLong && a.shortOwner.equals(owner!) ? " / Short" : ""}</td>
        <td className="right num">{fmtAmt(cps)}</td><td className="right num">{fmtPrice(fromPrice(a.entryPrice))}</td><td className="right num">{fmtPrice(p0)}</td>
        <td className="right num">{pay == null ? "—" : fmtAmt(pay)}</td>
        <td className={`right num ${pay == null ? "" : pay - cps >= 0 ? "long" : "short"}`}>{pay == null || !mine ? "—" : (pay - cps >= 0 ? "+" : "") + fmtAmt(pay - cps)}</td>
        <td className="right"><span className="tip r" data-tip="Settling closes both sides of the matched pair at the current reference price."><button className="btn sm" disabled={busy || !owner || !mpk} onClick={() => run("Settle", mpk!, (x) => txs.settle(x, mpk!, p as any))}>Settle{exhausted ? " (side exhausted)" : ""}</button></span></td>
      </tr>);
  };

  if (!tokenMint) return <div className="notice err">Invalid mint address.</div>;
  if (!loaded) return <div className="empty">Loading market…</div>;

  const name = row?.name ?? assess?.name ?? short(mint), sym = row?.symbol ?? assess?.symbol ?? "";
  const status = !m ? (row?.prescreen ?? "insufficient") : m.paused ? "paused" : "active";
  const spot = row?.priceUsd ?? assess?.assessment?.metrics?.priceUsd ?? null;
  const am = assess?.assessment;

  return (
    <>
      <div className="panel header-strip">
        <div className="row"><TokenImg url={row?.imageUrl} size={28} /><div><div style={{ fontSize: 16, fontWeight: 600 }}>{sym || name}</div><div className="muted small">{name}</div></div></div>
        <div className="stat"><span className="l">{m ? "Reference price (on-chain oracle)" : "Spot price (CoinGecko)"}</span><span className="bigprice num">{fmtPrice(m ? p0 : spot)}</span></div>
        {m && <div className="stat"><span className="l">Spot (CoinGecko)</span><span className="v num">{fmtPrice(spot)}</span></div>}
        <div className="stat"><span className="l">24h</span><span className={`v num ${row?.change24h == null ? "" : row.change24h >= 0 ? "long" : "short"}`}>{fmtPct(row?.change24h)}</span></div>
        <div className="stat"><span className="l">{row?.isFdv ? "FDV" : "Market cap"}</span><span className="v num">{compactUsd(row?.marketCapUsd)}</span></div>
        <div className="stat"><span className="l">Liquidity</span><span className="v num">{compactUsd(row?.liquidityUsd)}</span></div>
        <div className="stat"><span className="l">Status</span><span className="v"><StatusBadge s={status as any} /></span></div>
        {m && <>
          <div className="stat"><span className="l">Leverage</span><span className="v num">{L.toFixed(1)}×</span></div>
          <div className="stat"><span className="l">Oracle</span>
            <span className={`v ${stale ? "amber" : ""}`}>updated {ago(m.lastPriceTs.toNumber(), now)}{stale ? " (stale)" : ""}{" "}
              <button className="btn sm" disabled={busy} onClick={() => run("Refresh price", mpk!, async () => sigsOf(await post("/api/push-price", { mint })), false)}><RefreshCw size={12} /> Refresh price</button></span></div>
          <div className="stat"><span className="l">Developers</span><button className="btn sm" onClick={() => { setDevOpen(true); loadAssess(); }}><Users size={12} /> {restricted.length} restricted wallet{restricted.length === 1 ? "" : "s"}</button></div>
        </>}
      </div>

      <div className="trade">
        <Chart mint={mint} refPrice={m ? p0 : null} />
        {deployed ? (<>
          <div className="panel book">
            <div className="panel-h">Order book (on-chain)</div>
            <div className="hd"><span>Size</span><span className="right">Limit</span><span className="right">Maker</span></div>
            {mOrders.length === 0 && <div className="empty">No resting orders. New orders rest until another trader takes the other side.</div>}
            {mOrders.length > 0 && <>
              <div className="small short" style={{ padding: "2px 12px" }}>Shorts (resting)</div>
              {shorts.length ? shorts.map((o) => bookRow(o, "short")) : <div className="muted small" style={{ padding: "2px 12px" }}>none</div>}
              <div className="mid"><span className="num">{fmtPrice(p0)}</span><span className="muted small">reference</span></div>
              <div className="small long" style={{ padding: "2px 12px" }}>Longs (resting)</div>
              {longs.length ? longs.map((o) => bookRow(o, "long")) : <div className="muted small" style={{ padding: "2px 12px" }}>none</div>}
            </>}
          </div>
          <div className="panel">
            <div className="panel-b">
              <div className="sidetog"><button className={`long ${side === "long" ? "on" : ""}`} onClick={() => setSide("long")}>Long</button><button className={`short ${side === "short" ? "on" : ""}`} onClick={() => setSide("short")}>Short</button></div>
              <div className="seg" style={{ marginTop: 12 }}><button className={mode === "take" ? "on" : ""} onClick={() => setMode("take")}>Take order</button><button className={mode === "place" ? "on" : ""} onClick={() => setMode("place")}>Place order</button></div>
              {side === "short" && iAmRestricted && <div className="notice warn" style={{ marginTop: 12 }}>This wallet is an identified developer. The program will reject any order or fill that makes you short.</div>}
              {mode === "take" && !pickedOrd && <div className="muted" style={{ marginTop: 12 }}>Pick an opposite-side order from the book. It executes immediately at the on-chain reference price.</div>}
              {mode === "take" && pickedOrd && <div className="muted" style={{ marginTop: 12 }}>Taking {isLongSide(pickedOrd.account.side) ? "long" : "short"} order by {short(pickedOrd.account.owner.toBase58())}: up to {fmtAmt(tu(pickedOrd.account.remaining), 6)} test-USDC.</div>}
              <div className="field"><label>Collateral (test-USDC)</label>
                <div className="inwrap"><input inputMode="decimal" value={coll} onChange={(e) => setColl(e.target.value)} placeholder="0.00" />
                  <button className="btn sm max" onClick={() => setColl(String(mode === "take" && pickedOrd ? Math.min(free, tu(pickedOrd.account.remaining)) : Math.min(free, hi)))}>Max</button></div></div>
              {mode === "place" && <div className="field"><label>Limit price, USD (optional; blank = any)</label><input inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} placeholder={side === "long" ? "fills only if oracle ≤ limit" : "fills only if oracle ≥ limit"} /></div>}
              <div style={{ marginTop: 12 }}>
                <div className="kv"><span>Available (free)</span><span className="num">{fmtAmt(free, 6)}</span></div>
                <div className="kv"><span>Leverage</span><span className="num">{L.toFixed(1)}×</span></div>
                <div className="kv"><span>Max loss</span><span className="num">{fmtAmt(Math.max(collN, 0), 6)} test-USDC</span></div>
                <div className="kv"><span>Max payout</span><span className="num">{fmtAmt(2 * Math.max(collN, 0), 6)} test-USDC</span></div>
                <div className="kv"><span>Payout floor price</span><span className="num">{fmtPrice(floor)}</span></div>
                <div className="kv"><span>Min / max order</span><span className="num">{fmtAmt(lo)} / {fmtAmt(hi)}</span></div>
              </div>
              <button className={`btn block ${side}`} style={{ marginTop: 12 }} disabled={busy || needWallet || !valid} onClick={submit}>
                {needWallet ? "Connect wallet" : mode === "take" ? `Take order as ${side}` : `Place ${side} order`}</button>
              {mode === "place" && <div className="muted small" style={{ marginTop: 8 }}>Rests unmatched until another trader fills it. Protocol supplies no liquidity.</div>}
              <div className="muted small" style={{ marginTop: 4 }}>Fills execute at the on-chain reference price. Each side escrows the same collateral; payout is bounded to 0–2C.</div>
              <button className="btn sm ghost" style={{ marginTop: 12 }} onClick={() => setFundsOpen(!fundsOpen)}>{fundsOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />} Funds</button>
              {fundsOpen && <div className="stack" style={{ marginTop: 8 }}>
                <div className="kv"><span>Free / locked</span><span className="num">{fmtAmt(free, 6)} / {user ? fmtAmt(tu(user.locked), 6) : "0"}</span></div>
                <button className="btn" disabled={busy || !owner} onClick={() => run("Faucet", mpk!, async () => sigsOf(await post("/api/faucet", { owner: owner!.toBase58() })), false)}>Faucet (test-USDC)</button>
                <div className="row"><input value={dep} onChange={(e) => setDep(e.target.value)} /><button className="btn" disabled={busy || !owner || !(Number(dep) > 0)} onClick={() => run("Deposit", mpk!, (x) => txs.deposit(x, mpk!, Number(dep)))}>Deposit</button></div>
                <div className="row"><input value={wd} onChange={(e) => setWd(e.target.value)} /><button className="btn" disabled={busy || !owner || !(Number(wd) > 0)} onClick={() => run("Withdraw", mpk!, (x) => txs.withdraw(x, mpk!, Number(wd)))}>Withdraw</button></div>
              </div>}
            </div>
          </div>
        </>) : (
          <div className="panel" style={{ gridColumn: "2 / 4" }}>
            <div className="panel-h">Not deployed</div>
            <div className="panel-b stack">
              {cfg ? <button className="btn" disabled={busy || !am?.eligible} onClick={() => run("Create market", null, async () => sigsOf(await post("/api/create-market", { mint })), false)}>Create market (operator-signed)</button>
                : <div className="notice">Not deployed — market creation is operator-only on this deployment.</div>}
              {assessErr && <div className="notice err">Assessment failed: {assessErr}</div>}
              {!am && !assessErr && <div className="muted">Running full assessment…</div>}
              {am && <>
                <div><b className={am.eligible ? "long" : "short"}>{am.eligible ? "Eligible" : "Not eligible"}</b> <span className="muted">(full assessment; eligibility ≠ counterparty liquidity)</span></div>
                {am.reasons?.map((r: string) => <div key={r} className="notice err">{r}</div>)}
                {am.warnings?.map((r: string) => <div key={r} className="notice warn">{r}</div>)}
                <div>
                  <div className="kv"><span>Daily volatility</span><span className="num">{am.metrics?.dailyVol == null ? "—" : (am.metrics.dailyVol * 100).toFixed(1) + "%"}</span></div>
                  <div className="kv"><span>Pools</span><span className="num">{am.metrics?.poolCount ?? "—"}</span></div>
                  <div className="kv"><span>24h volume</span><span className="num">{compactUsd(am.metrics?.volume24hUsd)}</span></div>
                </div>
                {am.limits && <div className="muted small">Recommended limits: leverage {am.limits.leverageBps / 10000}×, min {am.limits.minCollateralUsdc} / max order {am.limits.maxOrderCollateralUsdc} / max OI {am.limits.maxOpenInterestUsdc} test-USDC, max staleness {am.limits.maxStalenessSecs}s.</div>}
              </>}
            </div>
          </div>
        )}
      </div>

      {deployed && (
        <div className="panel" style={{ marginTop: 12 }}>
          <div className="tabs" style={{ padding: "0 4px" }}>
            <button className={tab === "pos" ? "on" : ""} onClick={() => setTab("pos")}>Positions ({myPos.length})</button>
            <button className={tab === "ord" ? "on" : ""} onClick={() => setTab("ord")}>Open orders ({myOrders.length})</button>
            <button className={tab === "act" ? "on" : ""} onClick={() => setTab("act")}>Activity</button>
          </div>
          <div style={{ overflow: "auto" }}>
            {tab === "pos" && (!owner ? <div className="empty">Connect a wallet to see your positions.</div> :
              <table className="t compact"><thead><tr><th>ID</th><th>Side</th><th className="right">Collateral / side</th><th className="right">Entry</th><th className="right">Reference</th><th className="right">Est. payout</th><th className="right">Est. P&amp;L</th><th></th></tr></thead>
                <tbody>{myPos.map((p) => posRow(p, true))}{exhaustedOthers.map((p) => posRow(p, false))}
                  {!myPos.length && !exhaustedOthers.length && <tr><td colSpan={8}><div className="empty">No positions in this market.</div></td></tr>}</tbody></table>)}
            {tab === "ord" && (!owner ? <div className="empty">Connect a wallet to see your orders.</div> :
              <table className="t compact"><thead><tr><th>Side</th><th className="right">Remaining</th><th className="right">Original</th><th className="right">Limit</th><th></th></tr></thead>
                <tbody>{myOrders.map((o) => <tr key={o.publicKey.toBase58()}><td className={isLongSide(o.account.side) ? "long" : "short"}>{isLongSide(o.account.side) ? "Long" : "Short"}</td>
                  <td className="right num">{fmtAmt(tu(o.account.remaining), 6)}</td><td className="right num">{fmtAmt(tu(o.account.collateral), 6)}</td>
                  <td className="right num">{o.account.limitPrice.isZero() ? "Any" : fmtPrice(fromPrice(o.account.limitPrice))}</td>
                  <td className="right"><button className="btn sm" disabled={busy} onClick={() => run("Cancel order", mpk!, (x) => txs.cancelOrder(x, mpk!, o.publicKey))}>Cancel</button></td></tr>)}
                  {!myOrders.length && <tr><td colSpan={5}><div className="empty">No open orders.</div></td></tr>}</tbody></table>)}
            {tab === "act" && <>
              <div className="muted small" style={{ padding: "8px 12px" }}>This session — transactions submitted from this browser only.</div>
              <table className="t compact"><tbody>{activity.filter((a) => a.market === mpk?.toBase58()).map((a, i) => <tr key={i}>
                <td className="muted">{new Date(a.ts).toLocaleTimeString()}</td><td>{a.label}</td><td className={a.ok ? "long" : "short"}>{a.ok ? "Confirmed" : a.error}</td>
                <td className="right">{a.sigs.map((s) => <a key={s} href={explorerTx(s)} target="_blank" rel="noreferrer" className="mono">{s.slice(0, 10)}… <ExternalLink size={11} style={{ verticalAlign: "-1px" }} /></a>)}</td></tr>)}
                {!activity.some((a) => a.market === mpk?.toBase58()) && <tr><td><div className="empty">No transactions yet this session.</div></td></tr>}</tbody></table></>}
          </div>
        </div>
      )}

      {devOpen && (
        <Dialog title="Identified developer wallets" onClose={() => setDevOpen(false)}>
          <div className="stack">
            <div className="notice warn"><Info size={12} style={{ verticalAlign: "-2px" }} /> Identification is address-based. The program blocks listed wallets from short exposure, but an anonymous or unidentified wallet can circumvent it. This does not mean all developers are blocked.</div>
            <div className="muted small">Restricted on-chain for this market: {restricted.length}</div>
            {restricted.map((a) => { const d = assess?.developers?.find((x: any) => x.address === a);
              return <div key={a} className="panel" style={{ padding: 8 }}>
                <div className="mono" style={{ wordBreak: "break-all" }}>{a}</div>
                <div className="small t2">{d ? `${d.role} · confidence ${d.confidence}` : assess ? "No evidence in current assessment" : assessErr ? "Evidence unavailable" : "Loading evidence…"}</div>
                {d?.evidence && <div className="small muted">{d.evidence}</div>}
                <div className="small">On-chain long exposure here: <b className="num">{fmtAmt(devExposure(a))}</b> test-USDC</div></div>; })}
            {!restricted.length && <div className="empty">No restricted wallets configured for this market.</div>}
            {assess?.devNotes?.map((n: string) => <div key={n} className="muted small">{n}</div>)}
          </div>
        </Dialog>
      )}
    </>
  );

  function bookRow(o: Acc, s: "long" | "short") {
    const k = o.publicKey.toBase58(); const mine = !!owner && o.account.owner.equals(owner);
    return (
      <div key={k} className={`r ${picked === k ? "sel" : ""}`} onClick={() => !mine && pickOrder(o)} title={mine ? "Your order" : "Click to take this order"}>
        <span className={`num ${s}`}>{fmtAmt(tu(o.account.remaining), 4)}</span>
        <span className="right num">{o.account.limitPrice.isZero() ? "Any" : fmtPrice(fromPrice(o.account.limitPrice))}</span>
        <span className="right mono">{mine ? "You" : short(o.account.owner.toBase58())}</span>
      </div>);
  }
}
