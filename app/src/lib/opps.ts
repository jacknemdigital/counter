import { PublicKey } from "@solana/web3.js";
import { Acc, isLongSide, tu } from "./market";

export type Opp = {
  kind: "order" | "listing"; key: string; mint: string; marketKey: string;
  waitingSide: "long" | "short"; action: "Short" | "Long" | "Buy long" | "Buy short";
  collateral: number; notional: number; leverage: number; href: string; text: string;
};
/** Real unmatched orders and exit listings from /api/chain data only (no synthesized entries). */
export function buildOpps(markets: Acc[], orders: Acc[], listings: Acc[], listingPos: Map<string, any>): Opp[] {
  const byMk = new Map(markets.map((m) => [m.publicKey.toBase58(), m]));
  const out: Opp[] = [];
  for (const o of orders) {
    const m = byMk.get((o.account.market as PublicKey).toBase58()); if (!m || m.account.paused) continue;
    const c = tu(o.account.remaining); if (c <= 0) continue;
    const lev = Number(m.account.leverageBps) / 10000; const mint = m.account.tokenMint.toBase58(); const long = isLongSide(o.account.side);
    out.push({ kind: "order", key: o.publicKey.toBase58(), mint, marketKey: m.publicKey.toBase58(), waitingSide: long ? "long" : "short", action: long ? "Short" : "Long", collateral: c, notional: c * lev, leverage: lev,
      href: `/trade/${mint}?mode=deriv&side=${long ? "short" : "long"}&order=${o.publicKey.toBase58()}`, text: long ? "Long collateral waiting" : "Short collateral waiting" });
  }
  for (const l of listings) {
    const m = byMk.get((l.account.market as PublicKey).toBase58()); if (!m || m.account.paused) continue;
    const p = listingPos.get(l.account.position.toBase58()); if (!p) continue;
    const c = tu(p.collateralPerSide); const lev = Number(m.account.leverageBps) / 10000; const mint = m.account.tokenMint.toBase58(); const long = isLongSide(l.account.side);
    out.push({ kind: "listing", key: l.publicKey.toBase58(), mint, marketKey: m.publicKey.toBase58(), waitingSide: long ? "long" : "short", action: long ? "Buy long" : "Buy short", collateral: c, notional: c * lev, leverage: lev,
      href: `/trade/${mint}?mode=deriv&side=${long ? "long" : "short"}&listing=${l.publicKey.toBase58()}`, text: `${long ? "Long" : "Short"} side for sale at mark` });
  }
  return out.sort((a, b) => b.collateral - a.collateral);
}
