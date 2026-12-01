// Executable accounting model for Counter V2 (transfer-at-mark exits + position split).
// Mirrors the on-chain integer math exactly (BigInt, floor division). Run: npx ts-node model/accounting.ts
//
// Definitions (per matched position, per-side collateral C, entry P0, leverage L in bps):
//   delta(P)  = min(C, floor(C * L * |P - P0| / (P0 * 10_000)))
//   E_long(P) = C + delta (P >= P0) or C - delta (P < P0);  E_short(P) = 2C - E_long(P)
// Ledger: each user has free + locked. A side's holder carries `locked += C` (escrow attribution),
// NOT equity. Vault balance == sum(free + locked) at all times.
//
// transfer_side(position, side, buyer) at fresh oracle price P1:
//   E = E_side(P1) (exact integer);  require E >= C * MIN_TRANSFER_EQUITY_BPS / 10_000
//   buyer.free -= E;  buyer.locked += C;  seller.locked -= C;  seller.free += E;  owner[side] = buyer
//   => vault unchanged; counterparty's position terms (C, P0, L, its own side) are untouched,
//      so its final payout is identical to the no-transfer world. Seller realizes E now;
//      buyer's final net = payout_side(P_final) - E. Max loss for buyer = E, max payout = 2C.
// split_position(position, amount a), 0 < a < C:
//   new position (a, P0, L, same owners); original C -= a. Each holder's locked unchanged in total.
//   Payout is linear in C up to floor rounding: |payout(a)+payout(C-a) - payout(C)| <= 1 unit per side.
// Fees: none (0). Emergency: refund_stale returns C per side (vault-neutral).

const BPS = 10_000n;
const MIN_TRANSFER_EQUITY_BPS = 2_500n;

function payouts(c: bigint, entry: bigint, price: bigint, lev: bigint): [bigint, bigint] {
  const up = price >= entry;
  const diff = up ? price - entry : entry - price;
  const mv = lev * diff, denom = entry * BPS;
  const delta = mv >= denom ? c : (c * mv) / denom;
  const long = up ? c + delta : c - delta;
  return [long, 2n * c - long];
}

type User = { free: bigint; locked: bigint };
type Pos = { c: bigint; entry: bigint; lev: bigint; long: string; short: string };
class Ledger {
  users = new Map<string, User>();
  vault = 0n;
  pos: Pos[] = [];
  u(k: string) { if (!this.users.has(k)) this.users.set(k, { free: 0n, locked: 0n }); return this.users.get(k)!; }
  deposit(k: string, a: bigint) { this.u(k).free += a; this.vault += a; }
  open(long: string, short: string, c: bigint, entry: bigint, lev: bigint) {
    if (this.u(long).free < c || this.u(short).free < c) throw new Error("insufficient"); // atomic like a tx
    for (const k of [long, short]) { const u = this.u(k); u.free -= c; u.locked += c; }
    this.pos.push({ c, entry, lev, long, short }); return this.pos.length - 1;
  }
  equity(i: number, side: "long" | "short", price: bigint) { const p = this.pos[i]; const [l, s] = payouts(p.c, p.entry, price, p.lev); return side === "long" ? l : s; }
  transfer(i: number, side: "long" | "short", buyer: string, price: bigint) {
    const p = this.pos[i];
    const other = side === "long" ? p.short : p.long;
    const seller = p[side];
    if (buyer === seller || buyer === other) throw new Error("self");
    const e = this.equity(i, side, price);
    if (e * BPS < p.c * MIN_TRANSFER_EQUITY_BPS) throw new Error("equity-too-low");
    const b = this.u(buyer), s = this.u(seller);
    if (b.free < e) throw new Error("insufficient");
    b.free -= e; b.locked += p.c; s.locked -= p.c; s.free += e; p[side] = buyer;
    return e;
  }
  split(i: number, a: bigint) { const p = this.pos[i]; if (a <= 0n || a >= p.c) throw new Error("bad split"); p.c -= a; this.pos.push({ ...p, c: a }); return this.pos.length - 1; }
  settle(i: number, price: bigint) {
    const p = this.pos[i]; const [l, s] = payouts(p.c, p.entry, price, p.lev);
    if (l + s !== 2n * p.c) throw new Error("payout sum");
    const L = this.u(p.long), S = this.u(p.short);
    L.locked -= p.c; S.locked -= p.c; L.free += l; S.free += s; p.c = 0n;
    return [l, s];
  }
  check() {
    let sum = 0n;
    for (const [k, u] of this.users) { if (u.free < 0n || u.locked < 0n) throw new Error(`negative ${k}`); sum += u.free + u.locked; }
    const lockedNeed = new Map<string, bigint>();
    for (const p of this.pos) if (p.c > 0n) { lockedNeed.set(p.long, (lockedNeed.get(p.long) ?? 0n) + p.c); lockedNeed.set(p.short, (lockedNeed.get(p.short) ?? 0n) + p.c); }
    for (const [k, u] of this.users) if (u.locked !== (lockedNeed.get(k) ?? 0n)) throw new Error(`locked attribution ${k}`);
    if (sum !== this.vault) throw new Error(`conservation ${sum} != ${this.vault}`);
  }
}

// deterministic PRNG
let seed = 0x9e3779b9n;
const rnd = (n: bigint) => { seed = (seed * 6364136223846793005n + 1442695040888963407n) & ((1n << 64n) - 1n); return (seed >> 11n) % n; };
const PRICE = 1_000_000_000n; // $0.001 * 1e12
const scenarios = [0n, 1n, 100_000n, 500_000n, 1_000_000n, 2_000_000n, 6_000_000n, 1_000_000_000n].map((m) => (PRICE * m) / 1_000_000n || 1n); // -100%..+999x incl. 90% collapse, 100%, 500% up

let checks = 0;
// 1. Entitlement preservation: counterparty payout identical with and without a transfer
for (const lev of [5_000n, 10_000n, 20_000n, 30_000n]) {
  for (const p1 of scenarios) for (const pf of scenarios) for (const side of ["long", "short"] as const) {
    const c = 1n + rnd(5_000_000_000n);
    const A = new Ledger(), B = new Ledger();
    for (const L of [A, B]) { ["a", "b", "r"].forEach((k) => L.deposit(k, 20_000_000_000n)); L.open("a", "b", c, PRICE, lev); }
    let e: bigint;
    try { e = B.transfer(0, side, "r", p1); } catch (err: any) { if (err.message === "equity-too-low") { checks++; continue; } throw err; }
    B.check();
    const [la, sa] = A.settle(0, pf), [lb, sb] = B.settle(0, pf);
    A.check(); B.check();
    if (side === "long") {
      if (sa !== sb) throw new Error("short entitlement changed");
      // seller (a) realized e; buyer (r) final net = lb - e
      if (B.u("a").free !== 20_000_000_000n - c + e) throw new Error("seller proceeds");
      if (B.u("r").free !== 20_000_000_000n - e + lb) throw new Error("buyer net");
    } else {
      if (la !== lb) throw new Error("long entitlement changed");
      if (B.u("b").free !== 20_000_000_000n - c + e) throw new Error("seller proceeds");
      if (B.u("r").free !== 20_000_000_000n - e + sb) throw new Error("buyer net");
    }
    checks++;
  }
}
// 2. Split rounding bound + conservation
for (let t = 0; t < 2_000; t++) {
  const c = 2n + rnd(10_000_000_000n), a = 1n + rnd(c - 1n), lev = [5_000n, 10_000n, 20_000n, 30_000n][Number(rnd(4n))];
  const pf = scenarios[Number(rnd(BigInt(scenarios.length)))] + rnd(PRICE);
  const whole = payouts(c, PRICE, pf || 1n, lev);
  const p1 = payouts(c - a, PRICE, pf || 1n, lev), p2 = payouts(a, PRICE, pf || 1n, lev);
  const dl = p1[0] + p2[0] - whole[0];
  if (dl < -1n || dl > 1n) throw new Error(`split rounding ${dl}`);
  if (p1[0] + p1[1] + p2[0] + p2[1] !== 2n * c) throw new Error("split conservation");
  checks++;
}
// 3. Randomized multi-user lifecycle: deposits, opens, transfers, splits, settles at random prices
for (let run = 0; run < 300; run++) {
  const L = new Ledger(); const users = ["u0", "u1", "u2", "u3", "u4", "u5"];
  users.forEach((k) => L.deposit(k, 1_000_000_000n + rnd(9_000_000_000n)));
  for (let step = 0; step < 60; step++) {
    const op = rnd(4n), price = (PRICE * (1n + rnd(8_000_000n))) / 1_000_000n || 1n;
    const live = L.pos.map((p, i) => [p, i] as const).filter(([p]) => p.c > 0n);
    try {
      if (op === 0n || !live.length) { const a = users[Number(rnd(6n))], b = users[Number(rnd(6n))]; if (a !== b) L.open(a, b, 1n + rnd(300_000_000n), price, [5_000n, 10_000n, 20_000n, 30_000n][Number(rnd(4n))]); }
      else { const [p, i] = live[Number(rnd(BigInt(live.length)))];
        if (op === 1n) L.transfer(i, rnd(2n) ? "long" : "short", users[Number(rnd(6n))], price);
        else if (op === 2n && p.c > 1n) L.split(i, 1n + rnd(p.c - 1n));
        else L.settle(i, price); }
    } catch (e: any) { if (!["insufficient", "self", "equity-too-low"].includes(e.message)) throw e; }
    L.check(); checks++;
  }
  for (const [p, i] of L.pos.map((p, i) => [p, i] as const)) if (p.c > 0n) L.settle(i, PRICE);
  L.check();
  for (const u of L.users.values()) if (u.locked !== 0n) throw new Error("residual lock");
}
console.log(`accounting model: ${checks} checks passed (conservation, locked attribution, entitlement preservation, split rounding <= 1 unit, no negative balances)`);
