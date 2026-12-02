"use client";
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import * as anchor from "@anchor-lang/core";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { usePathname } from "next/navigation";
import { PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import idl from "../idl/longtail.json";
import type { Longtail } from "../idl/longtail";
import { pdas, fmtErr, USDC, USDC_MINT_STR, PROGRAM_ID } from "../lib/client";
import { oracleAgeSecs } from "../lib/market";
import { mapError, Ctx } from "../lib/tx";

export type Acc<T = any> = { publicKey: PublicKey; account: T };
export type Toast = { id: number; label: string; state: "wallet" | "submitted" | "confirmed" | "failed"; sigs: string[]; error?: string };
export type Activity = { ts: number; label: string; sigs: string[]; ok: boolean; market?: string; error?: string };

type Ctxt = {
  program: anchor.Program<Longtail>; P: ReturnType<typeof pdas>; owner: PublicKey | null; usdcMint: PublicKey | null;
  markets: Acc[]; orders: Acc[]; positions: Acc[]; users: Acc[]; listings: Acc[]; listingPos: Map<string, any>; cfg: { createMarketEnabled: boolean; maxAutoMarkets: number }; loaded: boolean; dataTs: number; loadError: string | null;
  bal: { sol: number; usdc: number } | null; now: number; reload: (fresh?: boolean) => Promise<void>;
  /** Increments after every confirmed/failed tx (and oracle auto-refresh); Trade can depend on it to refetch /api/activity?fresh=1. */
  activityBump: number; bumpActivity: () => void;
  toast: Toast | null; dismissToast: () => void; busy: boolean; activity: Activity[];
  /** Runs an action with toast lifecycle; f receives a tx context (owner required). */
  run: (label: string, market: PublicKey | null, f: (c: Ctx) => Promise<string | string[]>, needsWallet?: boolean) => Promise<boolean>;
  post: (path: string, body: any) => Promise<any>;
};
const C = createContext<Ctxt>(null as any);
export const useCounter = () => useContext(C);
export const sigsOf = (j: any): string[] => Object.values(j.signatures || (j.sig ? { s: j.sig } : {})) as string[];

export default function CounterProvider({ children }: { children: ReactNode }) {
  const { connection } = useConnection();
  const wallet = useWallet();
  const owner = wallet.publicKey;
  const usdcMint = useMemo(() => (USDC_MINT_STR ? new PublicKey(USDC_MINT_STR) : null), []);
  const P = useMemo(() => pdas(PROGRAM_ID), []);
  const program = useMemo(() => {
    const w: any = wallet.publicKey && wallet.signTransaction
      ? { publicKey: wallet.publicKey, signTransaction: wallet.signTransaction, signAllTransactions: wallet.signAllTransactions }
      : { publicKey: PublicKey.default, signTransaction: async (t: any) => t, signAllTransactions: async (t: any) => t };
    return new anchor.Program<Longtail>(idl as any, new anchor.AnchorProvider(connection, w, { commitment: "confirmed" }));
  }, [connection, wallet.publicKey, wallet.signTransaction, wallet.signAllTransactions]);

  const [markets, setMarkets] = useState<Acc[]>([]);
  const [orders, setOrders] = useState<Acc[]>([]);
  const [listings, setListings] = useState<Acc[]>([]);
  const [listingPos, setListingPos] = useState<Map<string, any>>(new Map());
  const [cfg, setCfg] = useState({ createMarketEnabled: false, maxAutoMarkets: 25 });
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dataTs, setDataTs] = useState(0); // server snapshot time (ms) of the order book / positions
  const [bal, setBal] = useState<{ sol: number; usdc: number } | null>(null);
  const [now, setNow] = useState(Math.floor(Date.now() / 1000));
  const [toast, setToast] = useState<Toast | null>(null);
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState<Activity[]>([]);
  const tid = useRef(0);
  const [activityBump, setActivityBump] = useState(0);
  const bumpActivity = useCallback(() => setActivityBump((x) => x + 1), []);
  const pathname = usePathname();
  const pushed = useRef(new Map<string, number>());

  const [positions, setPositions] = useState<Acc[]>([]);
  const [users, setUsers] = useState<Acc[]>([]);
  const inflight = useRef(false);
  const dec = useCallback((name: string, rows: { pubkey: string; data: string }[] = []) =>
    rows.map((r) => { try { return { publicKey: new PublicKey(r.pubkey), account: (program.coder.accounts as any).decode(name, Buffer.from(r.data, "base64")) }; } catch { return null; } }).filter(Boolean) as Acc[], [program]);

  /** One shared read path: /api/chain (server-cached). fresh=true bypasses the server cache (honored at most once per 2s). */
  const reload = useCallback(async (fresh = false) => {
    setNow(Math.floor(Date.now() / 1000));
    if (inflight.current && !fresh) return;
    inflight.current = true;
    try {
      const q = new URLSearchParams(); if (owner) q.set("owner", owner.toBase58()); if (fresh) q.set("fresh", "1");
      const r = await fetch(`/api/chain?${q}`); const j = await r.json();
      if (!r.ok) throw new Error(j.error || r.statusText);
      const ms = dec("market", j.markets), os = dec("order", j.orders), ls = dec("exitListing", j.listings), ps = dec("position", j.positions);
      const pm = new Map(ps.map((p) => [p.publicKey.toBase58(), p.account]));
      const lp = new Map<string, any>();
      ls.forEach((l) => { const p = pm.get(l.account.position.toBase58()); if (p) lp.set(l.account.position.toBase58(), p); });
      setMarkets(ms); setOrders(os); setListings(ls); setListingPos(lp); setPositions(ps); setLoadError(null);
      setDataTs(typeof j.ts === "number" ? j.ts : Date.now());
      setUsers(owner ? dec("userAccount", j.users) : []);
      setBal(owner && j.bal ? j.bal : null);
    } catch (e) { setLoadError(fmtErr(e)); }
    inflight.current = false;
    setLoaded(true);
  }, [owner, dec]);

  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 5000); return () => clearInterval(t); }, []);
  // poll /api/chain every 5s (server cache absorbs it), paused while the tab is hidden
  useEffect(() => {
    const tick = () => { if (document.visibilityState === "visible") reload(); };
    const t = setInterval(tick, 5000);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", tick); };
  }, [reload]);
  // Oracle auto-refresh: on a deployed market page, when the price is older than 80% of maxStalenessSecs, ask the keeper endpoint
  // to push once (client de-dupe 2 min per mint; the server throttle stays authoritative; 429 ignored silently).
  const mintInPath = useMemo(() => /^\/trade\/([1-9A-HJ-NP-Za-km-z]{32,44})/.exec(pathname || "")?.[1] ?? null, [pathname]);
  useEffect(() => {
    if (!mintInPath || !loaded) return;
    const m = markets.find((x) => x.account.tokenMint.toBase58() === mintInPath);
    if (!m || m.account.paused) return;
    const age = oracleAgeSecs(m.account, now);
    const limit = Number(m.account.maxStalenessSecs) * 0.8;
    if (age == null || age < limit) return;
    const last = pushed.current.get(mintInPath) ?? 0;
    if (Date.now() - last < 120_000) return;
    pushed.current.set(mintInPath, Date.now());
    fetch("/api/push-price", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mint: mintInPath }) })
      .then((r) => { if (r.ok) { reload(true); bumpActivity(); } }).catch(() => {});
  }, [mintInPath, markets, loaded, now, reload, bumpActivity]);
  useEffect(() => { fetch("/api/config").then((r) => r.json()).then((j) => setCfg({ createMarketEnabled: !!j.createMarketEnabled, maxAutoMarkets: j.maxAutoMarkets ?? 25 })).catch(() => {}); }, []);

  const run: Ctxt["run"] = async (label, market, f, needsWallet = true) => {
    const id = ++tid.current;
    const sigsSoFar: string[] = [];
    setBusy(true);
    setToast({ id, label, state: "wallet", sigs: [] });
    const send = async (ixs: TransactionInstruction[]) => {
      if (!owner) throw new Error("Connect a wallet first.");
      const tx = new Transaction().add(...ixs);
      tx.feePayer = owner;
      const bh = await connection.getLatestBlockhash("confirmed");
      tx.recentBlockhash = bh.blockhash;
      const sig = await wallet.sendTransaction(tx, connection);
      sigsSoFar.push(sig);
      setToast({ id, label, state: "submitted", sigs: [...sigsSoFar] });
      const r = await connection.confirmTransaction({ signature: sig, blockhash: bh.blockhash, lastValidBlockHeight: bh.lastValidBlockHeight }, "confirmed");
      if (r.value.err) {
        let detail = JSON.stringify(r.value.err);
        try { const t = await connection.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: "confirmed" }); const l = t?.meta?.logMessages?.find((x) => x.includes("Error Code:")); if (l) detail = l; } catch {}
        throw new Error(detail);
      }
      return sig;
    };
    /** Sign + send a server-prepared, partially signed transaction (e.g. the faucet). */
    const sendPrepared = async (b64: string, lastValidBlockHeight: number) => {
      if (!owner) throw new Error("Connect a wallet first.");
      const tx = Transaction.from(Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0)));
      const sig = await wallet.sendTransaction(tx, connection);
      sigsSoFar.push(sig);
      setToast({ id, label, state: "submitted", sigs: [...sigsSoFar] });
      const r = await connection.confirmTransaction({ signature: sig, blockhash: tx.recentBlockhash!, lastValidBlockHeight }, "confirmed");
      if (r.value.err) throw new Error(JSON.stringify(r.value.err));
      return sig;
    };
    try {
      if (needsWallet && (!owner || !usdcMint)) throw new Error("Connect a wallet first.");
      const r = await f({ program, P, owner: owner ?? PublicKey.default, usdcMint: usdcMint ?? PublicKey.default, send, sendPrepared } as any);
      const sigs = Array.isArray(r) ? r : [r];
      setToast({ id, label, state: "confirmed", sigs });
      setActivity((a) => [{ ts: Date.now(), label, sigs, ok: true, market: market?.toBase58() }, ...a]);
      bumpActivity();
      await reload(true);
      setBusy(false);
      return true;
    } catch (e) {
      const error = mapError(fmtErr(e));
      setToast({ id, label, state: "failed", sigs: sigsSoFar, error });
      bumpActivity();
      reload(true).catch(() => {}); // failures are often caused by stale state: refresh immediately
      setActivity((a) => [{ ts: Date.now(), label, sigs: sigsSoFar, ok: false, market: market?.toBase58(), error }, ...a]);
      setBusy(false);
      return false;
    }
  };
  const post = async (path: string, body: any) => {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || r.statusText);
    return j;
  };
  return (
    <C.Provider value={{ program, P, owner, usdcMint, markets, orders, positions, users, listings, listingPos, cfg, loaded, loadError, dataTs, bal, now, reload, activityBump, bumpActivity, toast, dismissToast: () => setToast(null), busy, activity, run, post }}>
      {children}
    </C.Provider>
  );
}
