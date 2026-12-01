"use client";
import { createContext, ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import * as anchor from "@anchor-lang/core";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import idl from "../idl/longtail.json";
import type { Longtail } from "../idl/longtail";
import { pdas, fmtErr, USDC, USDC_MINT_STR, PROGRAM_ID } from "../lib/client";
import { mapError, Ctx } from "../lib/tx";

export type Acc<T = any> = { publicKey: PublicKey; account: T };
export type Toast = { id: number; label: string; state: "wallet" | "submitted" | "confirmed" | "failed"; sigs: string[]; error?: string };
export type Activity = { ts: number; label: string; sigs: string[]; ok: boolean; market?: string; error?: string };

type Ctxt = {
  program: anchor.Program<Longtail>; P: ReturnType<typeof pdas>; owner: PublicKey | null; usdcMint: PublicKey | null;
  markets: Acc[]; orders: Acc[]; loaded: boolean; loadError: string | null;
  bal: { sol: number; usdc: number } | null; now: number; reload: () => Promise<void>;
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
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [bal, setBal] = useState<{ sol: number; usdc: number } | null>(null);
  const [now, setNow] = useState(Math.floor(Date.now() / 1000));
  const [toast, setToast] = useState<Toast | null>(null);
  const [busy, setBusy] = useState(false);
  const [activity, setActivity] = useState<Activity[]>([]);
  const tid = useRef(0);

  const reload = useCallback(async () => {
    setNow(Math.floor(Date.now() / 1000));
    try {
      const ms = (await program.account.market.all()).filter((m) => !usdcMint || m.account.collateralMint.equals(usdcMint));
      const set = new Set(ms.map((m) => m.publicKey.toBase58()));
      const os = (await program.account.order.all()).filter((o) => set.has(o.account.market.toBase58()) && !o.account.remaining.isZero());
      setMarkets(ms as any); setOrders(os as any); setLoadError(null);
    } catch (e) { setLoadError(fmtErr(e)); }
    setLoaded(true);
    if (owner && usdcMint) {
      try {
        const sol = (await connection.getBalance(owner)) / LAMPORTS_PER_SOL;
        let usdc = 0;
        try { usdc = Number((await connection.getTokenAccountBalance(getAssociatedTokenAddressSync(usdcMint, owner))).value.amount) / USDC; } catch {}
        setBal({ sol, usdc });
      } catch {}
    } else setBal(null);
  }, [program, usdcMint, owner, connection]);

  useEffect(() => { reload(); }, [reload]);
  useEffect(() => { const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 5000); return () => clearInterval(t); }, []);
  useEffect(() => { const t = setInterval(reload, 30000); return () => clearInterval(t); }, [reload]);

  const run: Ctxt["run"] = async (label, market, f, needsWallet = true) => {
    const id = ++tid.current;
    setBusy(true);
    setToast({ id, label, state: "wallet", sigs: [] });
    try {
      if (needsWallet && (!owner || !usdcMint)) throw new Error("Connect a wallet first.");
      const r = await f({ program, P, owner: owner ?? PublicKey.default, usdcMint: usdcMint ?? PublicKey.default });
      const sigs = Array.isArray(r) ? r : [r];
      setToast({ id, label, state: "confirmed", sigs });
      setActivity((a) => [{ ts: Date.now(), label, sigs, ok: true, market: market?.toBase58() }, ...a]);
      await reload();
      setBusy(false);
      return true;
    } catch (e) {
      const error = mapError(fmtErr(e));
      setToast({ id, label, state: "failed", sigs: [], error });
      setActivity((a) => [{ ts: Date.now(), label, sigs: [], ok: false, market: market?.toBase58(), error }, ...a]);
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
    <C.Provider value={{ program, P, owner, usdcMint, markets, orders, loaded, loadError, bal, now, reload, toast, dismissToast: () => setToast(null), busy, activity, run, post }}>
      {children}
    </C.Provider>
  );
}
