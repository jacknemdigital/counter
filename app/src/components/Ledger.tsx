"use client";
// Public position ledger for one market: who opened what, at which price, how it closed, and PnL.
// Built only from on-chain events (/api/activity) plus current on-chain positions; nothing is estimated
// except unrealized PnL of still-open legs, which uses the same bounded-payout formula as the program.
import { fmtPrice } from "../lib/format";

const B = (x: any) => { try { return BigInt(String(x ?? "0")); } catch { return 0n; } };
const usdc = (micro: bigint) => Number(micro) / 1e6;
const px = (p: bigint) => Number(p) / 1e12;
const short = (a: string) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : "?");

type Leg = {
  key: string; position: string; side: "long" | "short"; wallet: string;
  size: bigint; cost: bigint; openPrice: bigint; openTs: number;
  closePrice?: bigint; closeTs?: number; closeKind?: "sold" | "settled"; realized?: bigint; inferred?: boolean;
};

/** Side equity (micro-USDC) at price p, same integer math as the on-chain compute_payouts. */
function equity(side: "long" | "short", c: bigint, p0: bigint, p: bigint, levBps: bigint): bigint {
  if (p0 <= 0n || p <= 0n) return c;
  const up = p >= p0, diff = up ? p - p0 : p0 - p;
  const mv = levBps * diff, denom = p0 * 10_000n;
  const delta = mv >= denom ? c : (c * mv) / denom;
  const long = up ? c + delta : c - delta;
  return side === "long" ? long : 2n * c - long;
}

export function buildLedger(act: any, chainPositions: any[], refPrice: bigint): Leg[] {
  const ev: { ts: number; order: number; kind: string; e: any }[] = [];
  for (const t of act?.trades ?? []) ev.push({ ts: t.blockTime ?? 0, order: t.kind === "open" ? 0 : 2, kind: t.kind, e: t });
  for (const s of act?.splits ?? []) ev.push({ ts: s.blockTime ?? 0, order: 1, kind: "split", e: s });
  for (const s of act?.settlements ?? []) ev.push({ ts: s.blockTime ?? 0, order: 3, kind: "settle", e: s });
  ev.sort((a, b) => a.ts - b.ts || a.order - b.order);

  const legs: Leg[] = [];
  const active = new Map<string, Leg>(); // `${position}|${side}` -> current holder's leg
  const add = (l: Leg) => { legs.push(l); active.set(`${l.position}|${l.side}`, l); };
  for (const { kind, e, ts } of ev) {
    if (kind === "open") {
      for (const side of ["long", "short"] as const) {
        add({ key: `${e.sig}-${side}`, position: e.position, side, wallet: side === "long" ? e.longOwner : e.shortOwner,
          size: B(e.collateralPerSide), cost: B(e.collateralPerSide), openPrice: B(e.entryPrice), openTs: ts });
      }
    } else if (kind === "exit") {
      const side = e.side as "long" | "short";
      const k = `${e.position}|${side}`;
      const prev = active.get(k);
      if (prev && !prev.closeKind) { prev.closePrice = B(e.price); prev.closeTs = ts; prev.closeKind = "sold"; prev.realized = B(e.proceeds) - prev.cost; }
      add({ key: `${e.sig}-buy`, position: e.position, side, wallet: e.buyer, size: B(e.collateral), cost: B(e.proceeds), openPrice: B(e.price), openTs: ts });
    } else if (kind === "split") {
      const amt = B(e.amount);
      for (const side of ["long", "short"] as const) {
        const p = active.get(`${e.position}|${side}`);
        if (!p || p.closeKind || p.size <= 0n) continue;
        const childCost = (p.cost * amt) / p.size;
        p.cost -= childCost; p.size -= amt;
        add({ key: `${e.sig}-${side}`, position: e.newPosition, side, wallet: p.wallet, size: amt, cost: childCost, openPrice: p.openPrice, openTs: p.openTs });
      }
    } else if (kind === "settle") {
      for (const side of ["long", "short"] as const) {
        const l = active.get(`${e.position}|${side}`);
        if (!l || l.closeKind) continue;
        l.closePrice = B(e.price); l.closeTs = ts; l.closeKind = "settled";
        l.realized = B(side === "long" ? e.longPayout : e.shortPayout) - l.cost;
      }
    }
  }
  // open positions older than the loaded history window: show them from chain state (cost assumed = collateral)
  for (const p of chainPositions) {
    const pos = p.publicKey.toBase58();
    for (const side of ["long", "short"] as const) {
      if (active.has(`${pos}|${side}`)) continue;
      const a = p.account;
      add({ key: `${pos}-${side}-chain`, position: pos, side, wallet: (side === "long" ? a.longOwner : a.shortOwner).toBase58(),
        size: B(a.collateralPerSide), cost: B(a.collateralPerSide), openPrice: B(a.entryPrice), openTs: Number(a.openedTs?.toString?.() ?? 0), inferred: true });
    }
  }
  // unrealized PnL for still-open legs, using current on-chain terms
  const byPos = new Map(chainPositions.map((p) => [p.publicKey.toBase58(), p.account]));
  for (const l of legs) {
    if (l.closeKind) continue;
    const a = byPos.get(l.position);
    if (!a) continue;
    const eq = equity(l.side, B(a.collateralPerSide), B(a.entryPrice), refPrice, B(a.leverageBps));
    (l as any).unrealized = eq - l.cost;
  }
  return legs
    .filter((l) => l.closeKind || byPos.has(l.position)) // drop legs whose position closed outside the loaded window
    .sort((a, b) => Number(!!a.closeKind) - Number(!!b.closeKind) || (b.closeTs ?? b.openTs) - (a.closeTs ?? a.openTs));
}

const ago = (ts: number) => {
  if (!ts) return "—";
  const s = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  return s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
};

const pnlOf = (l: Leg): bigint | undefined => (l.closeKind ? l.realized : (l as any).unrealized);
const fmtUsdc = (micro: bigint, sign = false) => `${sign && micro > 0n ? "+" : ""}${usdc(micro).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;

function FilterBtn({ wallet, onFilter, active }: { wallet: string; onFilter?: (w: string | null) => void; active?: boolean }) {
  if (!onFilter) return null;
  return (
    <button className="iconbtn" title={active ? "Clear wallet filter" : "Show only this wallet"} aria-label="Filter by wallet" onClick={() => onFilter(active ? null : wallet)}
      style={{ marginLeft: 6, opacity: active ? 1 : 0.55, background: "none", border: 0, color: "var(--text-2)", cursor: "pointer", padding: 0, lineHeight: 1 }}>
      <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M3 4h18l-7 8v6l-4 2v-8z" /></svg>
    </button>
  );
}

export function LedgerTable({ legs, owner, refPrice, filter, onFilter }: { legs: Leg[]; owner?: string | null; refPrice: bigint; filter?: string | null; onFilter?: (w: string | null) => void }) {
  const rows = filter ? legs.filter((l) => l.wallet === filter) : legs;
  if (!legs.length) return <div className="empty">No trades in this market yet. The first matched long and short will appear here.</div>;
  return (
    <>
      {filter && <div className="small" style={{ padding: "6px 12px", color: "var(--text-2)" }}>Showing trader <span className="mono">{short(filter)}</span> · <button className="linkbtn" onClick={() => onFilter?.(null)} style={{ background: "none", border: 0, color: "var(--text)", cursor: "pointer", padding: 0 }}>clear ✕</button></div>}
      <table className="t compact ledger">
        <thead><tr>
          <th>Age</th><th>Side</th><th className="right">Size</th><th className="right">Opened at</th><th className="right">Closed at</th><th className="right">PnL</th><th className="right">Trader</th>
        </tr></thead>
        <tbody>
          {rows.map((l) => {
            const pnl = pnlOf(l);
            const pct = pnl != null && l.cost > 0n ? (Number(pnl) / Number(l.cost)) * 100 : null;
            const cls = pnl == null ? "" : pnl > 0n ? "long" : pnl < 0n ? "short" : "";
            return (
              <tr key={l.key}>
                <td className="muted" title={new Date((l.closeTs ?? l.openTs) * 1000).toLocaleString()}>{ago(l.closeTs ?? l.openTs)}</td>
                <td className={l.side}>{l.side === "long" ? "Long" : "Short"}</td>
                <td className="right num">{fmtUsdc(l.size)}</td>
                <td className="right num" title={l.inferred ? "Opened before the loaded history window" : undefined}>{fmtPrice(px(l.openPrice))}</td>
                <td className="right num">{l.closeKind
                  ? <span title={l.closeKind === "sold" ? "Closed by selling the side (exit at mark)" : "Closed by settlement"}>{fmtPrice(px(l.closePrice!))}</span>
                  : <span className="muted" title={`Open. PnL is unrealized at the on-chain reference price ${fmtPrice(px(refPrice))}`}>Open</span>}</td>
                <td className={`right num ${cls}`}>{pnl == null ? "—" : fmtUsdc(pnl, true)}{pct != null && <span className="muted small"> {pct > 0 ? "+" : ""}{pct.toFixed(1)}%</span>}</td>
                <td className="right mono">{owner && l.wallet === owner ? "You" : short(l.wallet)}<FilterBtn wallet={l.wallet} onFilter={onFilter} active={filter === l.wallet} /></td>
              </tr>
            );
          })}
          {!rows.length && <tr><td colSpan={7}><div className="empty">No trades for this trader in the loaded history.</div></td></tr>}
        </tbody>
      </table>
    </>
  );
}

/** Wallets ranked by total PnL (realized + unrealized) from the same on-chain ledger. */
export function TopTraders({ legs, owner, onFilter }: { legs: Leg[]; owner?: string | null; onFilter?: (w: string | null) => void }) {
  const by = new Map<string, { wallet: string; longs: number; shorts: number; volume: bigint; realized: bigint; unrealized: bigint; open: number }>();
  for (const l of legs) {
    const r = by.get(l.wallet) ?? { wallet: l.wallet, longs: 0, shorts: 0, volume: 0n, realized: 0n, unrealized: 0n, open: 0 };
    if (l.side === "long") r.longs++; else r.shorts++;
    r.volume += l.size;
    if (l.closeKind) r.realized += l.realized ?? 0n; else { r.open++; r.unrealized += (l as any).unrealized ?? 0n; }
    by.set(l.wallet, r);
  }
  const rows = [...by.values()].sort((a, b) => Number(b.realized + b.unrealized - (a.realized + a.unrealized)));
  if (!rows.length) return <div className="empty">No traders in this market yet.</div>;
  return (
    <table className="t compact ledger">
      <thead><tr><th>#</th><th>Trader</th><th className="right">Longs / Shorts</th><th className="right">Volume</th><th className="right">Realized</th><th className="right">Unrealized</th><th className="right">Total PnL</th></tr></thead>
      <tbody>
        {rows.map((r, i) => {
          const tot = r.realized + r.unrealized;
          const c = (x: bigint) => (x > 0n ? "long" : x < 0n ? "short" : "");
          return (
            <tr key={r.wallet}>
              <td className="muted">{i + 1}</td>
              <td className="mono">{owner && r.wallet === owner ? "You" : short(r.wallet)}<FilterBtn wallet={r.wallet} onFilter={onFilter} /></td>
              <td className="right num"><span className="long">{r.longs}</span> / <span className="short">{r.shorts}</span>{r.open ? <span className="muted small"> · {r.open} open</span> : null}</td>
              <td className="right num">{fmtUsdc(r.volume)}</td>
              <td className={`right num ${c(r.realized)}`}>{fmtUsdc(r.realized, true)}</td>
              <td className={`right num ${c(r.unrealized)}`}>{r.open ? fmtUsdc(r.unrealized, true) : "—"}</td>
              <td className={`right num ${c(tot)}`}>{fmtUsdc(tot, true)}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
