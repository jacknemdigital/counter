"use client";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { PublicKey } from "@solana/web3.js";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useCounter } from "../../components/CounterProvider";
import PositionsTable, { viewOf } from "../../components/Positions";
import { txs } from "../../lib/tx";
import { fromPrice, explorerTx } from "../../lib/client";
import { fmtAmt, fmtPrice, short, ago } from "../../lib/format";
import { Acc, tu } from "../../lib/market";
import { useRowsFor } from "../../lib/hooks";
import { TokenImg } from "../../components/ui";
import { buildLedger } from "../../components/Ledger";
import { equity } from "../../lib/client";

export default function Portfolio() {
  const { owner, markets, listings, listingPos, orders, positions: allPos, users, run, busy, loaded, now, activity } = useCounter();
  const [hist, setHist] = useState<any>(null);
  const [histErr, setHistErr] = useState<string | null>(null);
  const mRows = useRowsFor(markets.map((m) => m.account.tokenMint.toBase58()));
  const [amts, setAmts] = useState<Record<string, string>>({});
  const state = "idle" as "idle" | "loading" | "err"; const err = ""; const load = () => {};
  const pos = useMemo(() => !owner ? [] : allPos.filter((p) => p.account.longOwner.equals(owner) || p.account.shortOwner.equals(owner)), [allPos, owner]);
  const ords = useMemo(() => !owner ? [] : orders.filter((o) => o.account.owner.equals(owner)), [orders, owner]);

  useEffect(() => {
    if (!owner) return;
    let dead = false;
    fetch(`/api/activity?owner=${owner.toBase58()}&limit=60`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); if (!dead) { setHist(j); setHistErr(null); } }).catch((e) => !dead && setHistErr(e.message));
    return () => { dead = true; };
  }, [owner, markets.length]);

  const [spotH, setSpotH] = useState<any>(null); const [spotErr, setSpotErr] = useState<string | null>(null); const [spotN, setSpotN] = useState(0);
  useEffect(() => {
    if (!owner) return; let dead = false; setSpotH(null); setSpotErr(null);
    fetch(`/api/spot/holdings?owner=${owner.toBase58()}`).then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error); if (!dead) setSpotH(j); }).catch((e) => !dead && setSpotErr(e.message));
    return () => { dead = true; };
  }, [owner, spotN]);

  const mkOf = useMemo(() => new Map(markets.map((m) => [m.publicKey.toBase58(), m])), [markets]);
  const symOf = (pk: PublicKey) => { const m = mkOf.get(pk.toBase58()); const mt = m?.account.tokenMint.toBase58(); return (mt && mRows.get(mt)?.symbol) || (mt ? short(mt) : short(pk.toBase58())); };
  const known = (a: Acc) => mkOf.has(a.account.market.toBase58());
  const U = users.filter(known), OS = ords.filter(known);
  const PV = useMemo(() => pos.map((p) => viewOf(p, owner, mkOf, listings, now)).filter(Boolean) as NonNullable<ReturnType<typeof viewOf>>[], [pos, owner, mkOf, listings, now]);
  const myListings = listings.filter((l) => owner && l.account.seller.equals(owner));

  // realized P&L reconstructed from on-chain events, per market where the wallet has a UserAccount (2 at a time)
  type Real = { realized: number; closed: number; wins: number; state: "loading" | "ok" | "err" | "pending" };
  const [real, setReal] = useState<Record<string, Real>>({});
  const uKey = U.map((u) => u.account.market.toBase58()).sort().join(",");
  useEffect(() => {
    if (!owner || !uKey) { setReal({}); return; }
    let dead = false; const me = owner.toBase58(); const queue = uKey.split(",");
    const one = async (mk: string) => {
      setReal((r) => ({ ...r, [mk]: { realized: 0, closed: 0, wins: 0, state: "loading" } }));
      try {
        const r = await fetch(`/api/activity?market=${mk}&limit=100`); const j = await r.json(); if (!r.ok) throw new Error(j.error);
        if (dead) return;
        if (j.pending) { setReal((x) => ({ ...x, [mk]: { realized: 0, closed: 0, wins: 0, state: "pending" } })); setTimeout(() => !dead && one(mk), 5000); return; }
        const m = mkOf.get(mk)?.account;
        const legs = buildLedger(j, allPos.filter((p) => p.account.market.toBase58() === mk), m ? BigInt(m.price.toString()) : 0n).filter((l) => l.wallet === me && l.closeKind);
        const realized = legs.reduce((a, l) => a + Number(l.realized ?? 0n) / 1e6, 0);
        setReal((x) => ({ ...x, [mk]: { realized, closed: legs.length, wins: legs.filter((l) => (l.realized ?? 0n) > 0n).length, state: "ok" } }));
      } catch { if (!dead) setReal((x) => ({ ...x, [mk]: { realized: 0, closed: 0, wins: 0, state: "err" } })); }
    };
    const worker = async () => { for (let mk = queue.shift(); mk && !dead; mk = queue.shift()) await one(mk); };
    worker(); worker();
    return () => { dead = true; };
  }, [owner, uKey]); // eslint-disable-line
  const realRows = Object.entries(real);
  const realTotal = realRows.reduce((a, [, r]) => a + r.realized, 0);
  const realDone = realRows.length > 0 && realRows.every(([, r]) => r.state === "ok");
  const sessionTx = activity;

  const free = U.reduce((s, u) => s + tu(u.account.free), 0), locked = U.reduce((s, u) => s + tu(u.account.locked), 0);
  const posEquity = PV.reduce((s, v) => s + (v.eq ?? 0), 0);
  const restingC = OS.reduce((s, o) => s + tu(o.account.remaining), 0);
  const lockedPos = PV.filter((v) => v.side === "long" && v.lockUntil > 0);
  const exp = new Map<string, { sym: string; lc: number; sc: number; ln: number; sn: number }>();
  for (const v of PV) { const k = v.mpk.toBase58(); const e = exp.get(k) ?? { sym: symOf(v.mpk), lc: 0, sc: 0, ln: 0, sn: 0 }; const L = v.m.leverageBps / 10000;
    if (v.side === "long") { e.lc += v.cps; e.ln += v.cps * L; } else { e.sc += v.cps; e.sn += v.cps * L; } exp.set(k, e); }
  const expRows = [...exp.values()];
  const tot = expRows.reduce((a, e) => ({ lc: a.lc + e.lc, sc: a.sc + e.sc, ln: a.ln + e.ln, sn: a.sn + e.sn }), { lc: 0, sc: 0, ln: 0, sn: 0 });
  const totalPnl = PV.reduce((s, v) => s + (v.eq == null ? 0 : v.eq - v.cps), 0);

  if (!owner) return <div className="panel"><div className="empty" style={{ padding: 48 }}><div style={{ marginBottom: 12 }}>Connect a wallet to see your balances, positions and orders.</div><WalletMultiButton /></div></div>;

  const Stat = ({ l, v, cls = "" }: { l: string; v: string; cls?: string }) => <div className="stat"><span className="l">{l}</span><span className={`v num ${cls}`}>{v}</span></div>;
  const me = owner.toBase58();
  const items = hist ? [
    ...hist.settlements.map((e: any) => ({ t: e.blockTime, type: "Settled", side: e.mySide, amt: tu(e.mySide === "long" ? e.longPayout : e.shortPayout), note: "payout at " + fmtPrice(fromPrice(BigInt(e.price))), sig: e.sig, market: e.market })),
    ...hist.trades.filter((e: any) => e.kind === "exit").map((e: any) => ({ t: e.blockTime, type: e.seller === me ? "Sold side" : "Bought side", side: e.side, amt: tu(e.proceeds), note: (e.seller === me ? "proceeds" : "paid") + " at mark " + fmtPrice(fromPrice(BigInt(e.price))), sig: e.sig, market: e.market })),
    ...hist.trades.filter((e: any) => e.kind === "open").map((e: any) => ({ t: e.blockTime, type: "Opened", side: e.longOwner === me ? "long" : "short", amt: tu(e.collateralPerSide), note: "collateral at entry " + fmtPrice(fromPrice(BigInt(e.entryPrice))), sig: e.sig, market: e.market })),
  ].sort((a: any, b: any) => b.t - a.t) : [];

  return (
    <div className="stack">
      <div className="row"><h1>Portfolio</h1></div>
      <div className="row"><h2 style={{ fontSize: 14, margin: 0 }}>Derivatives · Devnet test-USDC</h2><span className="muted small">Solana devnet, no real value</span></div>
      {state === "err" && <div className="notice err">Could not load portfolio: {err} <button className="btn sm" onClick={load}>Retry</button></div>}
      <div className="panel summary" style={{ gridTemplateColumns: "repeat(4, minmax(0,1fr))" }}>
        <Stat l="Available collateral" v={fmtAmt(free)} /><Stat l="Side equity (positions)" v={fmtAmt(posEquity)} /><Stat l="Account equity" v={fmtAmt(free + posEquity)} />
        <Stat l="Locked (escrow)" v={fmtAmt(locked)} />
        <Stat l="Open positions" v={String(PV.length)} /><Stat l="Open orders" v={String(OS.length)} /><Stat l="Listings" v={String(myListings.length)} />
        <Stat l="Unrealized P&L" v={(totalPnl >= 0 ? "+" : "") + fmtAmt(totalPnl)} cls={totalPnl >= 0 ? "long" : "short"} />
        <Stat l={realDone ? "Realized P&L" : "Realized P&L (loading)"} v={realRows.length ? (realTotal >= 0 ? "+" : "") + fmtAmt(realTotal) : "—"} cls={realTotal >= 0 ? "long" : "short"} /><Stat l="Resting order collateral" v={fmtAmt(restingC)} />
      </div>
      <div className="muted small">Position equity is the value of the sides you hold at current reference prices. &quot;Locked&quot; is escrow attribution inside the program, not equity. Account equity = available + side equity. Realized P&L is reconstructed from on-chain events for each of your markets (most recent 100 events per market; closed sides only, net of price paid for transferred sides). Unrealized P&amp;L = equity minus original collateral (excludes any price paid for a bought side). test-USDC has no value.</div>

      <div className="panel"><div className="panel-h">Balances by market</div>
        <table className="t compact"><thead><tr><th>Market</th><th className="right">Free</th><th className="right">Locked (escrow)</th><th>Deposit / withdraw (test-USDC)</th></tr></thead><tbody>
          {markets.map((m) => { const k = m.publicKey.toBase58(); const u = U.find((x) => x.account.market.equals(m.publicKey)); const a = amts[k] ?? "";
            return <tr key={k}><td><Link href={`/trade/${m.account.tokenMint.toBase58()}`}>{symOf(m.publicKey)}</Link></td>
              <td className="right num">{u ? fmtAmt(tu(u.account.free), 6) : "0"}</td><td className="right num">{u ? fmtAmt(tu(u.account.locked), 6) : "0"}</td>
              <td><div className="row"><input style={{ width: 100, height: 24 }} value={a} placeholder="amount" onChange={(e) => setAmts({ ...amts, [k]: e.target.value })} />
                <button className="btn sm" disabled={busy || !(Number(a) > 0)} onClick={() => run("Deposit", m.publicKey, (x) => txs.deposit(x, m.publicKey, Number(a)))}>Deposit</button>
                <button className="btn sm" disabled={busy || !(Number(a) > 0)} onClick={() => run("Withdraw", m.publicKey, (x) => txs.withdraw(x, m.publicKey, Number(a)))}>Withdraw</button></div></td></tr>; })}
          {loaded && !markets.length && <tr><td colSpan={4}><div className="empty">No deployed markets.</div></td></tr>}</tbody></table></div>

      <div className="panel"><div className="panel-h">Positions</div><div style={{ overflow: "auto" }}><PositionsTable rows={PV} showMarket symOf={symOf} /></div></div>

      <div className="panel"><div className="panel-h">Open orders</div>
        <table className="t compact"><thead><tr><th>Market</th><th>Side</th><th className="right">Remaining</th><th className="right">Limit</th><th></th></tr></thead><tbody>
          {OS.map((o) => <tr key={o.publicKey.toBase58()}><td>{symOf(o.account.market)}</td><td className={"long" in o.account.side ? "long" : "short"}>{"long" in o.account.side ? "Long" : "Short"}</td>
            <td className="right num">{fmtAmt(tu(o.account.remaining), 6)}</td><td className="right num">{o.account.limitPrice.isZero() ? "Any" : fmtPrice(fromPrice(o.account.limitPrice))}</td>
            <td className="right"><button className="btn sm" disabled={busy} onClick={() => run("Cancel order", o.account.market, (x) => txs.cancelOrder(x, o.account.market, o.publicKey))}>Cancel</button></td></tr>)}
          {!OS.length && <tr><td colSpan={5}><div className="empty">{state === "loading" ? "Loading…" : "No open orders."}</div></td></tr>}</tbody></table></div>

      <div className="panel"><div className="panel-h">Listings for sale</div>
        <table className="t compact"><thead><tr><th>Market</th><th>Side</th><th className="right">C</th><th className="right">Side equity now</th><th className="right">Min proceeds</th><th></th></tr></thead><tbody>
          {myListings.filter(known).map((l) => { const p = listingPos.get(l.account.position.toBase58()); const m = mkOf.get(l.account.market.toBase58())?.account; const sd = "long" in l.account.side ? "long" : "short";
            const e = p && m ? Number(equity(BigInt(p.collateralPerSide.toString()), BigInt(p.entryPrice.toString()), BigInt(m.price.toString()), BigInt(p.leverageBps), sd)) / 1e6 : null;
            return <tr key={l.publicKey.toBase58()}><td>{symOf(l.account.market)}</td><td className={sd}>{sd === "long" ? "Long" : "Short"}</td><td className="right num">{p ? fmtAmt(tu(p.collateralPerSide)) : "—"}</td><td className="right num">{e == null ? "—" : fmtAmt(e)}</td><td className="right num">{l.account.minProceeds.isZero() ? "—" : fmtAmt(tu(l.account.minProceeds))}</td>
              <td className="right"><button className="btn sm" disabled={busy} onClick={() => run("Cancel listing", l.account.market, (x) => txs.cancelExit(x, l.publicKey))}>Cancel listing</button></td></tr>; })}
          {!myListings.length && <tr><td colSpan={6}><div className="empty">No positions listed for sale. A listing needs a buyer; it is not an automatic exit.</div></td></tr>}</tbody></table></div>

      <div className="panel"><div className="panel-h">Developer commitments (long lock-ups)</div>
        <table className="t compact"><thead><tr><th>Market</th><th className="right">Committed C</th><th>Locked until</th><th>Status</th></tr></thead><tbody>
          {lockedPos.map((v) => <tr key={v.p.publicKey.toBase58()}><td>{symOf(v.mpk)}</td><td className="right num">{fmtAmt(v.cps)}</td><td>{new Date(v.lockUntil * 1000).toLocaleDateString()}</td><td>{v.locked ? <span className="badge watch">Committed</span> : <span className="muted">Lock expired</span>}</td></tr>)}
          {!lockedPos.length && <tr><td colSpan={4}><div className="empty">No commitment locks on your long positions.</div></td></tr>}</tbody></table>
        <div className="muted small" style={{ padding: "6px 12px" }}>A voluntary commitment: the long holder cannot close or transfer early; the counterparty can still settle. Not a safety guarantee.</div></div>

      <div className="panel"><div className="panel-h">Realized P&amp;L by market</div>
        <table className="t compact"><thead><tr><th>Market</th><th className="right">Closed sides</th><th className="right">Winning</th><th className="right">Realized (test-USDC)</th></tr></thead><tbody>
          {realRows.map(([mk, r]) => <tr key={mk}><td>{symOf(new PublicKey(mk))}</td>{r.state === "ok" ? <><td className="right num">{r.closed}</td><td className="right num">{r.wins}</td><td className={`right num ${r.realized >= 0 ? "long" : "short"}`}>{(r.realized >= 0 ? "+" : "") + fmtAmt(r.realized)}</td></> : <td colSpan={3} className="right muted">{r.state === "err" ? "Could not load events" : "Loading on-chain events…"}</td>}</tr>)}
          {!realRows.length && <tr><td colSpan={4}><div className="empty">No markets with an account yet.</div></td></tr>}</tbody></table></div>

      <div className="panel"><div className="panel-h">Analytics</div>
        <table className="t compact"><thead><tr><th>Token</th><th className="right">Long collateral</th><th className="right">Short collateral</th><th className="right">Long notional</th><th className="right">Short notional</th></tr></thead><tbody>
          {expRows.map((e) => <tr key={e.sym}><td>{e.sym}</td><td className="right num">{fmtAmt(e.lc)}</td><td className="right num">{fmtAmt(e.sc)}</td><td className="right num">{fmtAmt(e.ln)}</td><td className="right num">{fmtAmt(e.sn)}</td></tr>)}
          {expRows.length > 0 && <tr><td><b>Total</b></td><td className="right num">{fmtAmt(tot.lc)}</td><td className="right num">{fmtAmt(tot.sc)}</td><td className="right num">{fmtAmt(tot.ln)}</td><td className="right num">{fmtAmt(tot.sn)}</td></tr>}
          {!expRows.length && <tr><td colSpan={5}><div className="empty">No open exposure.</div></td></tr>}</tbody></table>
        <div className="muted small" style={{ padding: "6px 12px" }}>Collateral = escrowed C per side; notional = C × market leverage. Per-position return % is shown in the Positions table. Long and short are shown separately and not netted.</div></div>

      <div className="panel"><div className="panel-h">Settlement history</div>
        {histErr ? <div className="notice err" style={{ margin: 12 }}>Could not load history: {histErr}</div> : !hist ? <div className="empty">Loading history…</div> :
          <table className="t compact"><thead><tr><th>Time</th><th>Market</th><th>Side</th><th className="right">Payout</th><th>Detail</th><th>Tx</th></tr></thead><tbody>
            {items.filter((i: any) => i.type === "Settled").map((i: any, k: number) => <tr key={k}><td className="muted">{ago(i.t, now)}</td><td>{symOf(new PublicKey(i.market))}</td><td className={i.side}>{i.side === "long" ? "Long" : "Short"}</td><td className="right num">{fmtAmt(i.amt)}</td><td className="muted">{i.note}</td><td><a href={explorerTx(i.sig)} target="_blank" rel="noreferrer" className="mono">{i.sig.slice(0, 8)}…</a></td></tr>)}
            {!items.some((i: any) => i.type === "Settled") && <tr><td colSpan={6}><div className="empty">No settlements in recent transactions.</div></td></tr>}</tbody></table>}</div>

      <div className="panel"><div className="panel-h">This session&apos;s transactions</div>
        <table className="t compact"><tbody>{sessionTx.map((a, i) => <tr key={i}><td className="muted">{new Date(a.ts).toLocaleTimeString()}</td><td>{a.label}</td><td className={a.ok ? "long" : "short"}>{a.ok ? "Confirmed" : a.error}</td><td className="right">{a.sigs.map((sg) => <a key={sg} style={{ marginLeft: 6 }} href={explorerTx(sg)} target="_blank" rel="noreferrer" className="mono">{sg.slice(0, 8)}…</a>)}</td></tr>)}
          {!sessionTx.length && <tr><td><div className="empty">No transactions submitted from this browser yet.</div></td></tr>}</tbody></table></div>

      <div className="panel"><div className="panel-h">History (recent on-chain activity)</div>
        {histErr ? <div className="notice err" style={{ margin: 12 }}>Could not load history: {histErr}</div> : !hist ? <div className="empty">Loading history…</div> :
          <table className="t compact"><thead><tr><th>Time</th><th>Market</th><th>Event</th><th>Side</th><th className="right">test-USDC</th><th>Detail</th><th>Tx</th></tr></thead><tbody>
            {items.map((i: any, k: number) => <tr key={k}><td className="muted">{ago(i.t, now)}</td><td>{symOf(new PublicKey(i.market))}</td><td>{i.type}</td><td className={i.side}>{i.side === "long" ? "Long" : "Short"}</td><td className="right num">{fmtAmt(i.amt)}</td><td className="muted">{i.note}</td><td><a href={explorerTx(i.sig)} target="_blank" rel="noreferrer" className="mono">{i.sig.slice(0, 8)}…</a></td></tr>)}
            {!items.length && <tr><td colSpan={7}><div className="empty">No settlements, exits or fills found in recent transactions.</div></td></tr>}</tbody></table>}
        <div className="muted small" style={{ padding: "6px 12px" }}>Amounts are what the events report (payouts, proceeds, collateral). Net realized P&amp;L is not computed. Full history on <a href={`https://explorer.solana.com/address/${me}?cluster=devnet`} target="_blank" rel="noreferrer">Solana Explorer</a>.</div></div>
      <div className="row" style={{ marginTop: 16 }}><h2 style={{ fontSize: 14, margin: 0 }}>Spot · Mainnet wallet (read-only)</h2><span className="muted small">Real mainnet balances for {short(me)}. Separate from, and never summed with, the devnet test-USDC above.</span></div>
      <div className="panel"><div className="panel-h">Mainnet holdings</div>
        {spotErr ? <div className="notice err" style={{ margin: 12 }}>Could not load mainnet balances: {spotErr} <button className="btn sm" onClick={() => setSpotN(spotN + 1)}>Retry</button></div> : !spotH ? <div className="empty">Loading mainnet balances…</div> :
          <table className="t compact"><thead><tr><th>Token</th><th className="right">Balance</th><th className="right">USD value</th><th></th></tr></thead><tbody>
            {spotH.holdings.map((h: any) => <tr key={h.mint}><td><span className="row" style={{ gap: 6 }}><TokenImg url={h.imageUrl} size={18} /><b style={{ fontWeight: 600 }}>{h.symbol ?? short(h.mint)}</b>{h.name && <span className="muted small">{h.name}</span>}</span></td>
              <td className="right num">{fmtAmt(h.balance, 6)}</td><td className="right num">{h.valueUsd == null ? "—" : "$" + fmtAmt(h.valueUsd, 2)}</td>
              <td className="right"><Link className="btn sm ghost" href={`/trade/${h.mint}?mode=spot`}>Spot</Link></td></tr>)}
            {!spotH.holdings.length && <tr><td colSpan={4}><div className="empty">No SOL or SPL token balances found on Solana mainnet for this address.</div></td></tr>}</tbody></table>}
        <div className="muted small" style={{ padding: "6px 12px" }}>Network: Solana mainnet · read-only (no transactions) · USD values from CoinGecko on-chain data where available.</div></div>
    </div>
  );
}
