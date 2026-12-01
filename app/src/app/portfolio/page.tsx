"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { useCounter, Acc } from "../../components/CounterProvider";
import { txs } from "../../lib/tx";
import { fromPrice, payouts, USDC } from "../../lib/client";
import { fmtAmt, fmtPrice, short } from "../../lib/format";

const tu = (n: any) => Number(n.toString()) / USDC;

export default function Portfolio() {
  const { owner, program, markets, run, busy, loaded } = useCounter();
  const [users, setUsers] = useState<Acc[]>([]);
  const [pos, setPos] = useState<Acc[]>([]);
  const [ords, setOrds] = useState<Acc[]>([]);
  const [amts, setAmts] = useState<Record<string, string>>({});
  const [state, setState] = useState<"idle" | "loading" | "err">("idle");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    if (!owner) return;
    setState("loading");
    const o = owner.toBase58();
    try {
      const [u, pl, ps, od] = await Promise.all([
        program.account.userAccount.all([{ memcmp: { offset: 8, bytes: o } }]),
        program.account.position.all([{ memcmp: { offset: 48, bytes: o } }]),
        program.account.position.all([{ memcmp: { offset: 80, bytes: o } }]),
        program.account.order.all([{ memcmp: { offset: 40, bytes: o } }]),
      ]);
      const seen = new Set<string>();
      setUsers(u as any); setPos([...pl, ...ps].filter((p) => !seen.has(p.publicKey.toBase58()) && seen.add(p.publicKey.toBase58())) as any);
      setOrds(od.filter((x) => !x.account.remaining.isZero()) as any); setState("idle");
    } catch (e: any) { setErr(e.message); setState("err"); }
  }, [owner, program]);
  useEffect(() => { load(); }, [load, markets]);

  const mkOf = useMemo(() => new Map(markets.map((m) => [m.publicKey.toBase58(), m])), [markets]);
  const sym = (pk: string) => { const m = mkOf.get(pk); return m ? short(m.account.tokenMint.toBase58()) : short(pk); };
  const known = (a: Acc) => mkOf.has(a.account.market.toBase58());
  const U = users.filter(known), PS = pos.filter(known), OS = ords.filter(known);

  const free = U.reduce((s, u) => s + tu(u.account.free), 0), locked = U.reduce((s, u) => s + tu(u.account.locked), 0);
  const est = (p: Acc) => { const m = mkOf.get(p.account.market.toBase58())?.account; return m && m.price.gtn(0) ? payouts(BigInt(p.account.collateralPerSide.toString()), BigInt(p.account.entryPrice.toString()), BigInt(m.price.toString()), BigInt(p.account.leverageBps)) : null; };
  const pnl = (p: Acc) => { const e = est(p); if (!e) return null; const isLong = p.account.longOwner.equals(owner!); return Number(isLong ? e[0] : e[1]) / USDC - tu(p.account.collateralPerSide); };
  const totalPnl = PS.reduce((s, p) => s + (pnl(p) ?? 0), 0);

  if (!owner) return <div className="panel"><div className="empty" style={{ padding: 48 }}><div style={{ marginBottom: 12 }}>Connect a wallet to see your balances, positions and orders.</div><WalletMultiButton /></div></div>;

  const Stat = ({ l, v, cls = "" }: { l: string; v: string; cls?: string }) => <div className="stat"><span className="l">{l}</span><span className={`v num ${cls}`}>{v}</span></div>;
  return (
    <div className="stack">
      <div className="row"><h1>Portfolio</h1><span className="muted">test-USDC, Solana devnet</span></div>
      {state === "err" && <div className="notice err">Could not load portfolio: {err} <button className="btn sm" onClick={load}>Retry</button></div>}
      <div className="panel summary">
        <Stat l="Total collateral" v={fmtAmt(free + locked)} /><Stat l="Available" v={fmtAmt(free)} /><Stat l="Locked" v={fmtAmt(locked)} />
        <Stat l="Open positions" v={String(PS.length)} /><Stat l="Open orders" v={String(OS.length)} />
        <Stat l="Est. unrealized P&L" v={(totalPnl >= 0 ? "+" : "") + fmtAmt(totalPnl)} cls={totalPnl >= 0 ? "long" : "short"} />
      </div>

      <div className="panel"><div className="panel-h">Balances by market</div>
        <table className="t compact"><thead><tr><th>Market</th><th className="right">Free</th><th className="right">Locked</th><th>Deposit / withdraw (test-USDC)</th></tr></thead><tbody>
          {markets.map((m) => { const k = m.publicKey.toBase58(); const u = U.find((x) => x.account.market.equals(m.publicKey)); const a = amts[k] ?? "";
            return <tr key={k}><td><Link href={`/trade/${m.account.tokenMint.toBase58()}`}>{short(m.account.tokenMint.toBase58())}</Link></td>
              <td className="right num">{u ? fmtAmt(tu(u.account.free), 6) : "0"}</td><td className="right num">{u ? fmtAmt(tu(u.account.locked), 6) : "0"}</td>
              <td><div className="row"><input style={{ width: 100, height: 24 }} value={a} placeholder="amount" onChange={(e) => setAmts({ ...amts, [k]: e.target.value })} />
                <button className="btn sm" disabled={busy || !(Number(a) > 0)} onClick={() => run("Deposit", m.publicKey, (x) => txs.deposit(x, m.publicKey, Number(a)))}>Deposit</button>
                <button className="btn sm" disabled={busy || !(Number(a) > 0)} onClick={() => run("Withdraw", m.publicKey, (x) => txs.withdraw(x, m.publicKey, Number(a)))}>Withdraw</button></div></td></tr>; })}
          {loaded && !markets.length && <tr><td colSpan={4}><div className="empty">No active markets.</div></td></tr>}</tbody></table></div>

      <div className="panel"><div className="panel-h">Positions</div>
        <table className="t compact"><thead><tr><th>Market</th><th>Side</th><th className="right">Collateral / side</th><th className="right">Entry</th><th className="right">Reference</th><th className="right">Est. P&amp;L</th><th></th></tr></thead><tbody>
          {PS.map((p) => { const mk = mkOf.get(p.account.market.toBase58())!; const isLong = p.account.longOwner.equals(owner); const v = pnl(p);
            return <tr key={p.publicKey.toBase58()}><td>{sym(p.account.market.toBase58())} <span className="muted">#{p.account.id.toString()}</span></td>
              <td className={isLong ? "long" : "short"}>{isLong ? "Long" : "Short"}</td><td className="right num">{fmtAmt(tu(p.account.collateralPerSide))}</td>
              <td className="right num">{fmtPrice(fromPrice(p.account.entryPrice))}</td><td className="right num">{fmtPrice(fromPrice(mk.account.price))}</td>
              <td className={`right num ${v == null ? "" : v >= 0 ? "long" : "short"}`}>{v == null ? "—" : (v >= 0 ? "+" : "") + fmtAmt(v)}</td>
              <td className="right"><span className="tip r" data-tip="Settling closes both sides of the matched pair at the current reference price."><button className="btn sm" disabled={busy} onClick={() => run("Settle", p.account.market, (x) => txs.settle(x, p.account.market, p as any))}>Settle</button></span></td></tr>; })}
          {!PS.length && <tr><td colSpan={7}><div className="empty">{state === "loading" ? "Loading…" : "No open positions."}</div></td></tr>}</tbody></table></div>

      <div className="panel"><div className="panel-h">Open orders</div>
        <table className="t compact"><thead><tr><th>Market</th><th>Side</th><th className="right">Remaining</th><th className="right">Limit</th><th></th></tr></thead><tbody>
          {OS.map((o) => <tr key={o.publicKey.toBase58()}><td>{sym(o.account.market.toBase58())}</td><td className={"long" in o.account.side ? "long" : "short"}>{"long" in o.account.side ? "Long" : "Short"}</td>
            <td className="right num">{fmtAmt(tu(o.account.remaining), 6)}</td><td className="right num">{o.account.limitPrice.isZero() ? "Any" : fmtPrice(fromPrice(o.account.limitPrice))}</td>
            <td className="right"><button className="btn sm" disabled={busy} onClick={() => run("Cancel order", o.account.market, (x) => txs.cancelOrder(x, o.account.market, o.publicKey))}>Cancel</button></td></tr>)}
          {!OS.length && <tr><td colSpan={5}><div className="empty">{state === "loading" ? "Loading…" : "No open orders."}</div></td></tr>}</tbody></table></div>

      <div className="panel"><div className="panel-h">Settlement history</div>
        <div className="empty">Settlement history isn't indexed in this version — see transactions on <a href={`https://explorer.solana.com/address/${owner.toBase58()}?cluster=devnet`} target="_blank" rel="noreferrer">Solana Explorer</a>.</div></div>
    </div>
  );
}
