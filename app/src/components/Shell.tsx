"use client";
import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { Search, X, ExternalLink, Loader2, Check, AlertTriangle } from "lucide-react";
import { useCounter } from "./CounterProvider";
import Onboarding from "./Onboarding";
import { explorerTx } from "../lib/client";
import { isMint, fmtAmt, fmtPrice } from "../lib/format";
import { TokenImg } from "./ui";
import { useRowsFor } from "../lib/hooks";
import { Notifier, Toasts, Bell } from "./Alerts";

type SRow = { mint: string; symbol: string; name: string; imageUrl: string | null; priceUsd: number | null; tag: string };

function GlobalSearch() {
  const router = useRouter();
  const { markets } = useCounter();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [res, setRes] = useState<SRow[]>([]);
  const [sel, setSel] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const listed = useMemo(() => new Set(markets.map((m) => m.account.tokenMint.toBase58())), [markets]);
  const lrows = useRowsFor(useMemo(() => [...listed], [listed]));
  useEffect(() => {
    const v = q.trim();
    if (!v) { setRes([]); return; }
    let dead = false;
    const t = setTimeout(async () => {
      const out = new Map<string, SRow>();
      const vl = v.toLowerCase();
      for (const [mint, r] of lrows) if (r && (mint === v || r.symbol.toLowerCase().startsWith(vl) || r.name.toLowerCase().startsWith(vl))) out.set(mint, { mint, symbol: r.symbol, name: r.name, imageUrl: r.imageUrl, priceUsd: r.priceUsd, tag: "Listed" });
      try {
        const j = await (await fetch(`/api/universe?view=all&q=${encodeURIComponent(v)}&pageSize=8`)).json();
        for (const r of j.rows ?? []) if (!out.has(r.mint)) out.set(r.mint, { mint: r.mint, symbol: r.symbol, name: r.name, imageUrl: r.imageUrl, priceUsd: r.priceUsd, tag: listed.has(r.mint) ? "Listed" : r.screen?.tier === "eligible" ? "Candidate" : "Ineligible" });
      } catch {}
      if (!dead) { setRes([...out.values()].slice(0, 8)); setSel(0); }
    }, 250);
    return () => { dead = true; clearTimeout(t); };
  }, [q]); // eslint-disable-line
  useEffect(() => {
    const h = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h);
  }, []);
  const go = (mint: string) => { setOpen(false); setQ(""); router.push(`/trade/${mint}`); };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setSel((x) => Math.min(res.length - 1, x + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setSel((x) => Math.max(0, x - 1)); }
    else if (e.key === "Escape") setOpen(false);
    else if (e.key === "Enter") { const v = q.trim(); if (isMint(v)) go(v); else if (res[sel]) go(res[sel].mint); }
  };
  return (
    <div className="search" ref={box}>
      <Search size={14} />
      <input placeholder="Search name, ticker or mint" value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} onKeyDown={onKey} aria-label="Search tokens" />
      {open && q.trim() && (
        <div className="sdrop" role="listbox">
          {res.length ? res.map((r, i) => (
            <a key={r.mint} href={`/trade/${r.mint}`} className={i === sel ? "on" : ""} role="option" aria-selected={i === sel} onClick={(e) => { e.preventDefault(); go(r.mint); }}>
              <TokenImg url={r.imageUrl} size={20} /><b style={{ fontWeight: 600 }}>{r.symbol}</b><span className="muted" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 120 }}>{r.name}</span>
              <span className="grow" /><span className="num t2">{fmtPrice(r.priceUsd)}</span><span className={`badge ${r.tag === "Listed" ? "active" : r.tag === "Candidate" ? "elig" : "inelig"}`}>{r.tag}</span>
            </a>)) : <div className="empty">{isMint(q.trim()) ? "Press Enter to open this mint." : "No matches."}</div>}
        </div>)}
    </div>
  );
}

function Nav() {
  const path = usePathname();
  const { owner, bal } = useCounter();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const link = (href: string, label: string, on: boolean) => <Link href={href} className={on ? "active" : ""}>{label}</Link>;
  return (
    <header className="nav">
      <Link href="/" className="wordmark">counter</Link>
      <nav className="navlinks">
        {link("/", "Markets", path === "/" || path.startsWith("/intelligence"))}
        {link("/trade", "Trade", path.startsWith("/trade"))}
        {link("/portfolio", "Portfolio", path.startsWith("/portfolio"))}
      </nav>
      <GlobalSearch />
      <span className="grow" />
      <span className="pill tip" data-tip="Solana devnet. Test-USDC has no value.">Devnet</span>
      {owner && bal && <span className="bal num" title="Test-USDC (no value) and devnet SOL">{fmtAmt(bal.usdc, 2)} test-USDC</span>}
      {mounted && <Bell />}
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
  const path = usePathname();
  return (
    <>
      <Nav />
      <main className={path === "/" || path.startsWith("/trade") ? "bleed" : ""}><Onboarding />{children}</main>
      <ToastView />
      <Notifier /><Toasts />
      <footer className="statusbar">
        <span>Devnet · test-USDC has no value · trusted keeper oracle (not decentralized)</span>
        <span className="grow" />
        <Link href="/intelligence">Market data</Link>
        <a href="https://github.com/jacknemdigital/counter" target="_blank" rel="noreferrer">GitHub</a>
      </footer>
    </>
  );
}
