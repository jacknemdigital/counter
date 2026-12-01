import { NextResponse } from "next/server";
import { BorshCoder, utils } from "@anchor-lang/core";
import { Connection, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import idl from "../../../idl/longtail.json";
import { PROGRAM_ID, USDC_MINT_STR, USDC } from "../../../lib/client";
import { SERVER_RPC } from "../../../lib/server";
export const dynamic = "force-dynamic";

const TTL = 5_000;
const conn = new Connection(SERVER_RPC, "confirmed");
const coder = new BorshCoder(idl as any);
const disc = (name: string) => utils.bytes.bs58.encode(Buffer.from((idl as any).accounts.find((a: any) => a.name === name).discriminator));
type Raw = { pubkey: string; data: string };
const raw = (a: { pubkey: PublicKey; account: { data: Buffer } }): Raw => ({ pubkey: a.pubkey.toBase58(), data: a.account.data.toString("base64") });
const gpa = async (name: string, extra: any[] = []) =>
  (await conn.getProgramAccounts(PROGRAM_ID, { filters: [{ memcmp: { offset: 0, bytes: disc(name) } }, ...extra] }));

type Entry<T> = { ts: number; data?: T; p?: Promise<T> };
let global: Entry<any> = { ts: 0 };
const owners = new Map<string, Entry<any>>();
let lastFresh = 0;

async function loadGlobal() {
  const mf = USDC_MINT_STR ? [{ memcmp: { offset: 72, bytes: USDC_MINT_STR } }] : [];
  const [m, o, l, p] = await Promise.all([gpa("Market", mf), gpa("Order"), gpa("ExitListing"), gpa("Position")]);
  const marketKeys = new Set(m.map((x) => x.pubkey.toBase58()));
  const orders = o.filter((x) => { try { return !(coder.accounts.decode("Order", x.account.data) as any).remaining.isZero(); } catch { return false; } });
  const inMk = (x: { account: { data: Buffer } }) => marketKeys.has(new PublicKey(x.account.data.subarray(8, 40)).toBase58());
  return { markets: m.map(raw), orders: orders.filter(inMk).map(raw), listings: l.filter(inMk).map(raw), positions: p.filter(inMk).map(raw), ts: Date.now() };
}
async function loadOwner(owner: string) {
  const pk = new PublicKey(owner);
  const users = await gpa("UserAccount", [{ memcmp: { offset: 8, bytes: owner } }]);
  let sol = 0, usdc = 0;
  try { sol = (await conn.getBalance(pk)) / LAMPORTS_PER_SOL; } catch {}
  if (USDC_MINT_STR) { try { usdc = Number((await conn.getTokenAccountBalance(getAssociatedTokenAddressSync(new PublicKey(USDC_MINT_STR), pk))).value.amount) / USDC; } catch {} }
  return { users: users.map(raw), bal: { sol, usdc }, ts: Date.now() };
}
async function cached<T>(e: Entry<T>, force: boolean, load: () => Promise<T>): Promise<T> {
  if (!force && e.data && Date.now() - e.ts < TTL) return e.data;
  if (e.p) return e.p; // in-flight dedupe
  e.p = load().then((d) => { e.data = d; e.ts = Date.now(); return d; }).catch((err) => { if (e.data) return e.data; throw err; }).finally(() => { e.p = undefined; });
  return e.p;
}

export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const owner = sp.get("owner");
  if (owner && !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(owner)) return NextResponse.json({ error: "invalid owner" }, { status: 400 });
  let force = false;
  if (sp.get("fresh") === "1" && Date.now() - lastFresh > 2000) { force = true; lastFresh = Date.now(); }
  try {
    const g = await cached(global, force, loadGlobal);
    let o: any = {};
    if (owner) {
      if (!owners.has(owner)) { if (owners.size > 200) owners.clear(); owners.set(owner, { ts: 0 }); }
      o = await cached(owners.get(owner)!, force, () => loadOwner(owner));
    }
    return NextResponse.json({ ...g, ...o });
  } catch (e: any) { return NextResponse.json({ error: e.message }, { status: 502 }); }
}
