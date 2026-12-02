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

export default function Portfolio() {
  const { owner, markets, listings, orders, positions: allPos, users, run, busy, loaded, now } = useCounter();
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

  const free = U.reduce((s, u) => s + tu(u.account.free), 0), locked = U.reduce((s, u) => s + tu(u.account.locked), 0);
  const posEquity = PV.reduce((s, v) => s + (v.eq ?? 0), 0);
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
        <Stat l="Free collateral" v={fmtAmt(free)} /><Stat l="Position equity" v={fmtAmt(posEquity)} /><Stat l="Total equity" v={fmtAmt(free + posEquity)} />
        <Stat l="Locked (escrow)" v={fmtAmt(locked)} />
        <Stat l="Open positions" v={String(PV.length)} /><Stat l="Open orders" v={String(OS.length)} /><Stat l="Listings" v={String(myListings.length)} />
        <Stat l="Unrealized P&L" v={(totalPnl >= 0 ? "+" : "") + fmtAmt(totalPnl)} cls={totalPnl >= 0 ? "long" : "short"} />
      </div>
      <div className="muted small">Position equity is the value of the sides you hold at current reference prices. &quot;Locked&quot; is escrow attribution inside the program, not equity. Total equity = free + position equity. Unrealized P&amp;L = equity minus original collateral (excludes any price paid for a bought side). test-USDC has no value.</div>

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
