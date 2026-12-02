import { NextResponse } from "next/server";
import { BorshCoder, EventParser, utils } from "@anchor-lang/core";
import { Connection, PublicKey } from "@solana/web3.js";
import idl from "../../../idl/longtail.json";
import { SERVER_RPC } from "../../../lib/server";
import { PROGRAM_ID, USDC_MINT_STR, pdas } from "../../../lib/client";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const cache = new Map<string, { ts: number; data: any }>();
/** Parsed events per transaction signature (immutable once confirmed): refreshes only fetch new transactions. */
const txEvents = new Map<string, any[]>();
const isPk = (s: string | null): s is string => !!s && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s);

/** Convert BN / PublicKey values into plain JSON. */
function ser(v: any): any {
  if (v == null) return v;
  if (typeof v === "bigint") return v.toString();
  if (v instanceof PublicKey) return v.toBase58();
  if (typeof v?.toArrayLike === "function") return v.toString();
  if (Array.isArray(v)) return v.map(ser);
  if (typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k.replace(/_([a-z])/g, (_, c) => c.toUpperCase()), ser(x)]));
  return v;
}
const sideOf = (s: any) => (s && "long" in s ? "long" : "short");

async function collect(conn: Connection, addrs: PublicKey[], limit: number) {
  const sigInfos = (await Promise.all(addrs.map((a) => conn.getSignaturesForAddress(a, { limit }, "confirmed"))))
    .flat().filter((s) => !s.err);
  const seen = new Set<string>();
  const sigs = sigInfos.filter((s) => (seen.has(s.signature) ? false : (seen.add(s.signature), true))).sort((a, b) => (b.blockTime ?? 0) - (a.blockTime ?? 0)).slice(0, limit);
  const parser = new EventParser(PROGRAM_ID, new BorshCoder(idl as any));
  const settleDisc = Buffer.from((idl as any).instructions.find((i: any) => i.name === "settle_position").discriminator);
  const toFetch = sigs.filter((s) => !txEvents.has(s.signature));
  for (let i = 0; i < toFetch.length; i += 5) {
    const batch = toFetch.slice(i, i + 5);
    let txs: any[] = [];
    let fetched = false;
    for (let attempt = 0; attempt < 4; attempt++) { // public RPCs rate-limit; back off and retry
      try { txs = await conn.getTransactions(batch.map((s) => s.signature), { maxSupportedTransactionVersion: 0, commitment: "confirmed" }); fetched = true; break; }
      catch { await new Promise((r) => setTimeout(r, 600 * (attempt + 1))); }
    }
    // a failed fetch is NOT "no events": surface it so callers keep loading/retry instead of caching an empty history
    if (!fetched) throw new Error("RPC rate limited while reading transaction history");
    txs.forEach((tx, j) => {
      if (!tx?.meta?.logMessages) return;
      // batch RPC responses are not guaranteed to be in request order: take the signature from the tx itself
      const sig: string = tx.transaction.signatures?.[0] ?? batch[j].signature; const blockTime = tx.blockTime ?? 0;
      let longUser: string | null = null, shortUser: string | null = null;
      try {
        const msg: any = tx.transaction.message;
        const keys = msg.staticAccountKeys ?? msg.accountKeys;
        const ixs = msg.compiledInstructions ?? msg.instructions ?? [];
        for (const ix of ixs) {
          if (!keys[ix.programIdIndex]?.equals(PROGRAM_ID)) continue;
          const data = typeof ix.data === "string" ? Buffer.from(utils.bytes.bs58.decode(ix.data)) : Buffer.from(ix.data);
          if (data.subarray(0, 8).equals(settleDisc)) { const idxs = ix.accountKeyIndexes ?? ix.accounts; longUser = keys[idxs[3]].toBase58(); shortUser = keys[idxs[4]].toBase58(); }
        }
      } catch {}
      const evs: any[] = [];
      try {
        for (const ev of parser.parseLogs(tx.meta!.logMessages!)) evs.push({ name: ev.name, data: ser(ev.data), sig, blockTime, longUser, shortUser });
      } catch {}
      txEvents.set(sig, evs);
    });
  }
  if (txEvents.size > 5000) { const drop = txEvents.size - 5000; let i = 0; for (const k of txEvents.keys()) { if (i++ >= drop) break; txEvents.delete(k); } }
  return sigs.flatMap((s) => txEvents.get(s.signature) ?? []);
}

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const market = sp.get("market"), owner = sp.get("owner");
  const limit = Math.min(200, Math.max(1, parseInt(sp.get("limit") ?? "100") || 100));
  if (!isPk(market) && !isPk(owner)) return NextResponse.json({ error: "market or owner required" }, { status: 400 });
  const key = `${market ?? ""}|${owner ?? ""}|${limit}`;
  let hit = cache.get(key);
  // fresh=1 (after a confirmed tx) skips the cache at most once per 3s per key
  if (sp.get("fresh") === "1" && hit && Date.now() - (lastFresh.get(key) ?? 0) > 3000) { lastFresh.set(key, Date.now()); hit = { ts: 0, data: hit.data }; }
  if (hit && Date.now() - hit.ts < 30_000) return NextResponse.json(hit.data);
  // stale-while-revalidate: public RPCs are slow/rate-limited, so serve a recent copy and refresh in the background
  if (hit && Date.now() - hit.ts < 600_000) { if (!inflight.has(key)) { const pr = compute(market, owner, limit, key).catch(() => {}).finally(() => inflight.delete(key)); inflight.set(key, pr); } return NextResponse.json(hit.data); }
  // cold: all concurrent requests share one computation; never hold a request longer than 15s
  if (!inflight.has(key)) { const pr = compute(market, owner, limit, key).finally(() => inflight.delete(key)); pr.catch(() => {}); inflight.set(key, pr); }
  const pending = { pending: true, trades: [], settlements: [], priceUpdates: [], locks: [], splits: [], matchedVolume: null };
  try {
    const data = await Promise.race([inflight.get(key)!, new Promise((r) => setTimeout(() => r(null), 15_000))]);
    return data ? NextResponse.json(data) : NextResponse.json(pending, { status: 202 });
  } catch (e: any) { return NextResponse.json({ ...pending, pending: false, error: "activity temporarily unavailable (RPC)" }, { status: 503 }); }
}
const inflight = new Map<string, Promise<any>>();
const lastFresh = new Map<string, number>();

async function compute(market: string | null, owner: string | null, limit: number, key: string) {
  {
    const conn = new Connection(SERVER_RPC, "confirmed");
    const P = pdas(PROGRAM_ID);
    let events: any[]; let matchedVolume: string | null = null;
    let ownerUsers = new Set<string>();
    if (isPk(market)) {
      const mk = new PublicKey(market);
      events = await collect(conn, [mk], limit);
      const info = await conn.getAccountInfo(mk);
      if (info) { try { matchedVolume = new BorshCoder(idl as any).accounts.decode("Market", info.data).matched_volume.toString(); } catch {} }
    } else {
      const o = new PublicKey(owner!);
      // wallet txs plus txs touching the wallet's per-market UserAccount PDAs (counterparty-initiated settles)
      const users = await conn.getProgramAccounts(PROGRAM_ID, { filters: [{ memcmp: { offset: 8, bytes: owner! } }, { dataSize: 97 }] }).catch(() => []);
      const all = users.length ? users.map((u) => u.pubkey) : [];
      ownerUsers = new Set(all.map((p) => p.toBase58()));
      events = await collect(conn, [o, ...all.slice(0, 10)], limit);
      events = events.filter((e) => {
        const d = e.data;
        if (e.name === "PositionOpened") return d.longOwner === owner || d.shortOwner === owner;
        if (e.name === "ExitTaken") return d.seller === owner || d.buyer === owner;
        if (e.name === "PositionSettled") return ownerUsers.has(e.longUser) || ownerUsers.has(e.shortUser);
        if (e.name === "LockCommitted") return d.owner === owner;
        return false;
      }).map((e) => (e.name === "PositionSettled" ? { ...e, mySide: ownerUsers.has(e.longUser) ? "long" : "short" } : e));
    }
    void USDC_MINT_STR; void P;
    const by = (n: string) => events.filter((e) => e.name === n);
    const norm = (e: any) => ({ ...e.data, side: e.data.side ? sideOf(e.data.side) : undefined, sig: e.sig, blockTime: e.blockTime, mySide: e.mySide });
    const trades = events.filter((e) => e.name === "PositionOpened" || e.name === "ExitTaken")
      .map((e) => ({ kind: e.name === "PositionOpened" ? "open" : "exit", ...norm(e) })).sort((a, b) => b.blockTime - a.blockTime);
    const data = {
      trades, settlements: by("PositionSettled").map(norm), priceUpdates: by("PriceUpdated").map(norm),
      locks: by("LockCommitted").map(norm), splits: by("PositionSplit").map(norm), matchedVolume,
    };
    cache.set(key, { ts: Date.now(), data });
    return data;
  }
}
