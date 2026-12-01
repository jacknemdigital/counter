"use client";
import Link from "next/link";
import { Check, Circle, X } from "lucide-react";
import { useCounter, sigsOf } from "./CounterProvider";
import { useLocal } from "../lib/hooks";
import { tu } from "../lib/market";

/** Compact "Get started" checklist for wallets with < 1 test-USDC deposited. Dismissal persists in localStorage. */
export default function Onboarding() {
  const { owner, bal, orders, listings, positions, users, markets, run, post, busy, loaded } = useCounter();
  const [dismissed, setDismissed] = useLocal<boolean>("counter.onboarding.dismissed", false);
  const s = owner ? { deposited: users.reduce((a, x) => a + tu(x.account.free) + tu(x.account.locked), 0), positions: positions.filter((p) => p.account.longOwner.equals(owner) || p.account.shortOwner.equals(owner)).length } : null;
  if (!owner || dismissed || !loaded || !s || s.deposited >= 1) return null;
  const myOrders = orders.filter((x) => x.account.owner.equals(owner)).length + listings.filter((l) => l.account.seller.equals(owner)).length;
  const first = markets[0]?.account.tokenMint.toBase58();
  const Step = ({ done, children }: { done: boolean; children: React.ReactNode }) => <span className={`st ${done ? "done" : ""}`}>{done ? <Check size={13} /> : <Circle size={13} className="muted" />}{children}</span>;
  return (
    <div className="panel" style={{ marginBottom: 12 }}>
      <div className="panel-h"><span className="grow">Get started</span><button className="btn sm ghost" aria-label="Dismiss" onClick={() => setDismissed(true)}><X size={12} /></button></div>
      <div className="checklist">
        <Step done>Use Phantom on <b>Devnet</b>; test-USDC has no value</Step>
        <Step done={(bal?.usdc ?? 0) > 0 || s.deposited > 0}>Faucet <button className="btn sm" disabled={busy} onClick={() => run("Faucet", null, async (c: any) => { const j = await post("/api/faucet", { owner: owner.toBase58() }); return [await c.sendPrepared(j.tx, j.lastValidBlockHeight)]; }, false)}>Get test-USDC</button></Step>
        <Step done={s.deposited >= 1}>Deposit into a market {first ? <Link href={`/trade/${first}`}>Open a market</Link> : null}</Step>
        <Step done={myOrders > 0 || s.positions > 0}>Take or post your first order</Step>
        <Step done={s.positions > 0}><Link href="/portfolio">View position</Link></Step>
      </div>
      <div className="muted small" style={{ padding: "0 12px 10px" }}>Counter never asks for your keys or seed phrase. If transactions fail, check that your wallet network is set to Devnet.</div>
    </div>
  );
}
