"use client";
import { ReactNode, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { Search, X, ExternalLink, Loader2, Check, AlertTriangle } from "lucide-react";
import { useCounter } from "./CounterProvider";
import Onboarding from "./Onboarding";
import { explorerTx } from "../lib/client";
import { isMint, fmtAmt } from "../lib/format";

function Nav() {
  const path = usePathname();
  const router = useRouter();
  const { owner, bal } = useCounter();
  const [q, setQ] = useState("");
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const link = (href: string, label: string, on: boolean) => <Link href={href} className={on ? "active" : ""}>{label}</Link>;
  const submit = () => {
    const v = q.trim();
    if (!v) return;
    if (isMint(v)) router.push(`/trade/${v}`); else router.push(`/?q=${encodeURIComponent(v)}`);
  };
  return (
    <header className="nav">
      <Link href="/" className="wordmark">counter<i /></Link>
      <nav className="navlinks">
        {link("/", "Discover", path === "/")}
        {link("/trade", "Trade", path.startsWith("/trade"))}
        {link("/portfolio", "Portfolio", path.startsWith("/portfolio"))}
      </nav>
      <div className="search">
        <Search size={14} />
        <input placeholder="Search name, symbol or mint" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === "Enter" && submit()} aria-label="Search tokens" />
      </div>
      <span className="grow" />
      <span className="pill">Devnet</span>
      {owner && bal && <span className="bal num">{fmtAmt(bal.usdc, 2)} test-USDC · {bal.sol.toFixed(3)} SOL</span>}
      {mounted ? <WalletMultiButton /> : <span style={{ width: 120 }} />}
    </header>
  );
}

function ToastView() {
  const { toast, dismissToast } = useCounter();
  useEffect(() => {
    if (toast?.state !== "confirmed") return;
    const t = setTimeout(dismissToast, 12000);
    return () => clearTimeout(t);
  }, [toast, dismissToast]);
  if (!toast) return null;
  const st = { wallet: ["Awaiting wallet approval", <Loader2 key="i" size={14} className="spin" />], submitted: ["Submitted", <Loader2 key="i" size={14} className="spin" />], confirmed: ["Confirmed", <Check key="i" size={14} className="long" />], failed: ["Failed", <AlertTriangle key="i" size={14} className="short" />] }[toast.state];
  return (
    <div className="toast" role="status">
      <div className="row"><span className="grow" style={{ fontWeight: 600 }}>{toast.label}</span>{st[1]}<span className="t2">{st[0]}</span>
        <button className="btn sm ghost" onClick={dismissToast} aria-label="Dismiss"><X size={12} /></button></div>
      {toast.state === "wallet" && <div className="muted small" style={{ marginTop: 4 }}>Approve in your wallet.</div>}
      {toast.state === "submitted" && <div className="muted small" style={{ marginTop: 4 }}>Submitted; waiting for confirmation.</div>}
      {toast.error && <div className="short" style={{ marginTop: 4 }}>{toast.error}</div>}
      {toast.sigs.map((s) => <div key={s} style={{ marginTop: 4 }}><a href={explorerTx(s)} target="_blank" rel="noreferrer" className="mono">{s.slice(0, 16)}… <ExternalLink size={11} style={{ verticalAlign: "-1px" }} /></a></div>)}
    </div>
  );
}

export default function Shell({ children }: { children: ReactNode }) {
  return (
    <>
      <Nav />
      <main><Onboarding />{children}</main>
      <ToastView />
      <footer className="statusbar">
        <span>Experimental · Solana devnet · test-USDC has no value · Reference price: multi-pool aggregate of CoinGecko on-chain data, posted by a disclosed trusted keeper (not a decentralized oracle)</span>
        <span className="grow" />
        <a href="https://github.com/jacknemdigital/counter" target="_blank" rel="noreferrer">GitHub</a>
      </footer>
    </>
  );
}
