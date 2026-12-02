// Read-only MAINNET wallet balances. No signing, no transactions. Server-only RPC.
import { NextResponse } from "next/server";
import { cgGet } from "../../../../../../intel/src/coingecko";
import { rowsFromTokens } from "../../../../lib/gt";
import { B58, WSOL, mainnetRpc } from "../../../../lib/spotServer";
export const dynamic = "force-dynamic";
export const maxDuration = 30;
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", TOKEN22 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
const cache = new Map<string, { t: number; v: any }>();
const rpc = async (method: string, params: any[]) => {
  const r = await fetch(mainnetRpc(), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), signal: AbortSignal.timeout(10000) });
  const j = await r.json(); if (j.error) throw new Error(j.error.message); return j.result;
};
export async function GET(req: Request) {
  const owner = new URL(req.url).searchParams.get("owner") ?? "";
  if (!B58.test(owner)) return NextResponse.json({ error: "Invalid owner address", code: "BAD_INPUT" }, { status: 400 });
  const hit = cache.get(owner); if (hit && Date.now() - hit.t < 30_000) return NextResponse.json(hit.v);
  try {
    const [sol, a, b] = await Promise.all([
      rpc("getBalance", [owner]),
      rpc("getTokenAccountsByOwner", [owner, { programId: TOKEN }, { encoding: "jsonParsed" }]),
      rpc("getTokenAccountsByOwner", [owner, { programId: TOKEN22 }, { encoding: "jsonParsed" }]),
    ]);
    const bal = new Map<string, number>();
    for (const acc of [...(a?.value ?? []), ...(b?.value ?? [])]) {
      const i = acc.account?.data?.parsed?.info; const ui = Number(i?.tokenAmount?.uiAmount ?? 0);
      if (i?.mint && ui > 0) bal.set(i.mint, (bal.get(i.mint) ?? 0) + ui);
    }
    const solUi = (sol?.value ?? 0) / 1e9;
    const mints = [...bal.keys()].sort((x, y) => bal.get(y)! - bal.get(x)!).slice(0, 30);
    const want = [...new Set([...mints, ...(solUi > 0 ? [WSOL] : [])])].slice(0, 30);
    let priced = new Map<string, any>();
    if (want.length) { try { const j = await cgGet(`/networks/solana/tokens/multi/${want.join(",")}?include=top_pools`, 120); priced = new Map(rowsFromTokens(j).map((r) => [r.mint, r])); } catch {} }
    const mk = (mint: string, symbol: string | null, amount: number) => { const r = priced.get(mint); const p = r?.priceUsd ?? null; return { mint, symbol: r?.symbol ?? symbol, name: r?.name ?? null, imageUrl: r?.imageUrl ?? null, balance: amount, priceUsd: p, valueUsd: p == null ? null : p * amount }; };
    const holdings = [...(solUi > 0 ? [mk(WSOL, "SOL", solUi)] : []), ...mints.map((m) => mk(m, null, bal.get(m)!))]
      .sort((x, y) => (y.valueUsd ?? -1) - (x.valueUsd ?? -1));
    const v = { network: "mainnet", owner, solBalance: solUi, holdings, fetchedAt: Date.now(), note: "Read-only mainnet balances. Not mixed with Counter's devnet test-USDC." };
    cache.set(owner, { t: Date.now(), v }); return NextResponse.json(v);
  } catch (e: any) { return NextResponse.json({ error: `Mainnet RPC error: ${e?.message ?? e}`, code: "UPSTREAM" }, { status: 502 }); }
}
