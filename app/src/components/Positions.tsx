"use client";
import { useEffect, useState } from "react";
import { PublicKey } from "@solana/web3.js";
import { useCounter } from "./CounterProvider";
import { Dialog } from "./ui";
import { txs } from "../lib/tx";
import { fromPrice, equity, USDC } from "../lib/client";
import { fmtAmt, fmtPrice, short } from "../lib/format";
import { Acc, tu, isLongSide, sideName } from "../lib/market";
import { alertStore, addAlert, removeAlert, askBrowserNotify } from "../lib/store";

export type PosView = { p: Acc; side: "long" | "short"; m: any; mpk: PublicKey; cps: number; eq: number | null; lockUntil: number; locked: boolean; listing?: Acc };

/** Build a view row for a position the connected wallet holds (or null). */
export function viewOf(p: Acc, owner: PublicKey | null, mkOf: Map<string, Acc>, listings: Acc[], now: number): PosView | null {
  const mk = mkOf.get(p.account.market.toBase58());
  if (!mk || !owner) return null;
  const side = p.account.longOwner.equals(owner) ? "long" : p.account.shortOwner.equals(owner) ? "short" : null;
  if (!side) return null;
  const m = mk.account;
  const eq = m.price.gtn(0) ? Number(equity(BigInt(p.account.collateralPerSide.toString()), BigInt(p.account.entryPrice.toString()), BigInt(m.price.toString()), BigInt(p.account.leverageBps), side)) / USDC : null;
  const lockUntil = p.account.lockUntil.toNumber();
  const listing = listings.find((l) => l.account.position.equals(p.publicKey) && sideName(l.account.side) === side);
  return { p, side, m, mpk: mk.publicKey, cps: tu(p.account.collateralPerSide), eq, lockUntil, locked: side === "long" && lockUntil > now, listing };
}

const day = 86400;
type Act = { kind: "sell" | "split" | "commit" | "alert"; v: PosView; fromAlert?: boolean } | null;

export default function PositionsTable({ rows, showMarket, symOf, autoExit }: { rows: PosView[]; showMarket?: boolean; symOf?: (mpk: PublicKey) => string; autoExit?: string | null }) {
  const { run, busy, now } = useCounter();
  const alerts = alertStore.use();
  const [aDir, setADir] = useState<"above" | "below">("below");
  // ?exit=<position>: opened from a price alert's "Exit now"; show the sell flow for that position once
  const [autoDone, setAutoDone] = useState<string | null>(null);
  useEffect(() => {
    if (!autoExit || autoDone === autoExit) return;
    const v = rows.find((r) => r.p.publicKey.toBase58() === autoExit);
    if (v) { setAutoDone(autoExit); setAct({ kind: v.listing ? "alert" : "sell", v, fromAlert: true }); if (v.listing) setAct(null); }
  }, [autoExit, rows, autoDone]);
  const [act, setAct] = useState<Act>(null);
  const [val, setVal] = useState("");
  const [date, setDate] = useState("");
  const close = () => { setAct(null); setVal(""); setDate(""); };
  const mp = (v: PosView) => v.mpk;

  const doAct = async () => {
    if (!act) return;
    const { v } = act;
    let ok = false;
    if (act.kind === "alert") {
      await askBrowserNotify();
      addAlert({ mint: v.m.tokenMint.toBase58(), symbol: symOf?.(v.mpk) ?? short(v.m.tokenMint.toBase58()), position: v.p.publicKey.toBase58(), side: v.side, dir: aDir, price: Number(val) });
      close(); return;
    }
    if (act.kind === "sell") ok = await run("List position for sale", mp(v), (x) => txs.listExit(x, v.p, v.side, Number(val) > 0 ? Number(val) : 0));
    else if (act.kind === "split") ok = await run("Split position", mp(v), (x) => txs.split(x, mp(v), v.p, Number(val), v.m.positionCount.toNumber()));
    else { const until = Math.floor(new Date(date + "T23:59:59Z").getTime() / 1000); ok = await run("Commit lock", mp(v), (x) => txs.commitLock(x, v.p, until)); }
    if (ok) close();
  };
  const maxDate = new Date((now + 365 * day) * 1000).toISOString().slice(0, 10);
  const minDate = new Date((Math.max(now, act?.v.lockUntil ?? 0) + day) * 1000).toISOString().slice(0, 10);

  return (
    <>
      <table className="t compact">
        <thead><tr>{showMarket && <th>Market</th>}<th>ID</th><th>Side</th><th className="right">Collateral C</th><th className="right">Entry</th><th className="right">Reference</th><th className="right">Side equity</th><th className="right">Est. P&amp;L</th><th>Status</th><th></th></tr></thead>
        <tbody>
          {rows.map((v) => {
            const pnl = v.eq == null ? null : v.eq - v.cps;
            const stale = v.m.lastPriceTs.toNumber() === 0 || now - v.m.lastPriceTs.toNumber() > v.m.maxStalenessSecs.toNumber();
            const sellBlock = v.locked ? "Long is under a commitment lock" : v.m.paused ? "Market paused" : stale ? "Reference price stale" : null;
            return (
              <tr key={v.p.publicKey.toBase58()}>
                {showMarket && <td>{symOf?.(v.mpk) ?? short(v.mpk.toBase58())}</td>}
                <td className="muted">#{v.p.account.id.toString()}</td>
                <td className={v.side}>{v.side === "long" ? "Long" : "Short"}</td>
                <td className="right num">{fmtAmt(v.cps)}</td>
                <td className="right num">{fmtPrice(fromPrice(v.p.account.entryPrice))}</td>
                <td className="right num">{fmtPrice(fromPrice(v.m.price))}</td>
                <td className="right num">{v.eq == null ? "—" : fmtAmt(v.eq)}</td>
                <td className={`right num ${pnl == null ? "" : pnl >= 0 ? "long" : "short"}`}><span className="tip r" data-tip="Equity minus original collateral C. Excludes any price you paid when buying a transferred side.">{pnl == null ? "—" : (pnl >= 0 ? "+" : "") + fmtAmt(pnl)}{pnl != null && v.cps > 0 && <span className="small"> ({(pnl >= 0 ? "+" : "") + ((pnl / v.cps) * 100).toFixed(1)}%)</span>}</span></td>
                <td className="small">
                  {v.listing && <span className="badge elig">For sale{v.listing.account.minProceeds.gtn(0) ? ` ≥ ${fmtAmt(tu(v.listing.account.minProceeds))}` : ""}</span>}{" "}
                  {v.side === "long" && v.lockUntil > 0 && <span className="tip" data-tip="Voluntary commitment: the long holder gave up early exit until this date. This is not a safety guarantee."><span className="badge watch">{v.locked ? "Committed until " : "Lock expired "}{new Date(v.lockUntil * 1000).toLocaleDateString()}</span></span>}
                </td>
                <td className="right"><div className="row" style={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
                  {v.listing
                    ? <button className="btn sm" disabled={busy} onClick={() => run("Cancel listing", mp(v), (x) => txs.cancelExit(x, v.listing!.publicKey))}>Cancel listing</button>
                    : <span className="tip r" data-tip={sellBlock ?? "List this side for sale at the current mark; a buyer pays side equity."}><button className="btn sm" disabled={busy || !!sellBlock} onClick={() => setAct({ kind: "sell", v })}>Sell</button></span>}
                  <button className="btn sm" disabled={busy} onClick={() => setAct({ kind: "split", v })}>Split</button>
                  <span className="tip r" data-tip={v.locked ? "Your long is committed; you cannot settle early (the counterparty can)." : "Settle closes both sides of the matched pair at the current reference price."}><button className="btn sm" disabled={busy || v.locked} onClick={() => run("Settle", mp(v), (x) => txs.settle(x, mp(v), v.p))}>Settle</button></span>
                  {v.side === "long" && <button className="btn sm" disabled={busy} onClick={() => setAct({ kind: "commit", v })}>Commit</button>}
                  <span className="tip r" data-tip="Local price alert (browser only, fires while Counter is open). Not a stop order."><button className="btn sm" onClick={() => { setADir(v.side === "long" ? "below" : "above"); setVal(""); setAct({ kind: "alert", v }); }}>Alert{alerts.filter((a) => a.position === v.p.publicKey.toBase58() && a.side === v.side && !a.triggeredAt).length ? " •" : ""}</button></span>
                </div></td>
              </tr>);
          })}
          {!rows.length && <tr><td colSpan={showMarket ? 10 : 9}><div className="empty">No open positions.</div></td></tr>}
        </tbody>
      </table>
      {act && (
        <Dialog title={act.kind === "sell" ? (act.fromAlert ? "Exit now: sell this side" : "Sell this side") : act.kind === "split" ? "Split position" : act.kind === "alert" ? "Price alert" : "Commit lock (long)"} onClose={close}>
          <div className="stack">
            {act.kind === "sell" && act.fromAlert && <div className="notice warn">Opened from a price alert. Exits are not automatic: this lists your side at the mark and needs a buyer, or you can settle, which closes both sides of the pair at the current reference price.</div>}
            {act.kind === "alert" && (() => { const pk = act.v.p.publicKey.toBase58(); const mine = alerts.filter((a) => a.position === pk && a.side === act.v.side); const ref = fromPrice(act.v.m.price); return <>
              <div className="notice warn">Alert only — Counter has no automatic stop orders; exits require a buyer or settlement. Alerts are stored in this browser and fire only while Counter is open.</div>
              <div className="seg"><button className={aDir === "below" ? "on" : ""} onClick={() => setADir("below")}>Reference falls to</button><button className={aDir === "above" ? "on" : ""} onClick={() => setADir("above")}>rises to</button></div>
              <div className="field" style={{ marginTop: 0 }}><label>Alert price, USD (reference now {fmtPrice(ref)})</label><input inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} placeholder={fmtPrice(ref * (aDir === "below" ? 0.9 : 1.1))} /></div>
              {mine.map((a) => <div key={a.id} className="row small"><span className="grow">{a.dir} {fmtPrice(a.price)}{a.triggeredAt ? " · triggered" : ""}</span><button className="btn sm ghost" onClick={() => removeAlert(a.id)}>Remove</button></div>)}</>; })()}
            {act.kind === "sell" && <>
              <div className="notice">Listing offers your {act.v.side} side at the current on-chain reference price. A buyer pays your side equity (now {act.v.eq == null ? "—" : fmtAmt(act.v.eq)} test-USDC) and takes over the original terms. Your counterparty is unaffected. Can&apos;t be taken if equity is below 25% of C ({fmtAmt(act.v.cps * 0.25)}).</div>
              <div className="field" style={{ marginTop: 0 }}><label>Minimum proceeds, test-USDC (optional)</label><input inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} placeholder="0 = any price at mark" /></div></>}
            {act.kind === "split" && <>
              <div className="notice">Carves part of this position into a new one with identical terms, so you can exit partially. Collateral C is {fmtAmt(act.v.cps, 6)}.</div>
              <div className="field" style={{ marginTop: 0 }}><label>Amount to split off (test-USDC, 0 &lt; amount &lt; C)</label><input inputMode="decimal" value={val} onChange={(e) => setVal(e.target.value)} /></div></>}
            {act.kind === "commit" && <>
              <div className="notice warn">You give up early exit and early settling on this long until the date. It can only be extended, max 365 days. This is a commitment, not a safety badge.</div>
              <div className="field" style={{ marginTop: 0 }}><label>Locked until</label><input type="date" min={minDate} max={maxDate} value={date} onChange={(e) => setDate(e.target.value)} /></div></>}
            <button className="btn block" disabled={busy || (act.kind === "commit" ? !date : act.kind === "split" ? !(Number(val) > 0 && Number(val) < act.v.cps) : act.kind === "alert" ? !(Number(val) > 0) : false)} onClick={doAct}>{act.kind === "alert" ? "Set alert" : act.fromAlert ? "List at mark" : "Confirm"}</button>
            {act.kind === "sell" && act.fromAlert && <button className="btn block" disabled={busy || act.v.locked} onClick={async () => { if (await run("Settle", mp(act.v), (x) => txs.settle(x, mp(act.v), act.v.p))) close(); }}>Settle instead (closes both sides)</button>}
          </div>
        </Dialog>
      )}
    </>
  );
}
