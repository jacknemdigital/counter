import * as anchor from "@anchor-lang/core";
import { PublicKey } from "@solana/web3.js";

export const PRICE_SCALE = 1_000_000_000_000n;
export const USDC = 1_000_000;
export const BPS = 10_000n;
export const PROGRAM_ID = new PublicKey(process.env.NEXT_PUBLIC_PROGRAM_ID || "CShwrxef7YhBNt9fnxPFXSuqFwFcSawjgEoC3NA4GBLj");
export const CLUSTER_URL = process.env.NEXT_PUBLIC_CLUSTER_URL || "https://api.devnet.solana.com";
export const USDC_MINT_STR = process.env.NEXT_PUBLIC_USDC_MINT || "";
export const BPF_LOADER = new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
export const explorerTx = (sig: string) => `https://explorer.solana.com/tx/${sig}?cluster=devnet`;

export const enc = (s: string) => Buffer.from(s);
export const u64le = (n: number | bigint | anchor.BN) => new anchor.BN(n.toString()).toArrayLike(Buffer, "le", 8);

export function pdas(programId: PublicKey) {
  const f = (seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, programId)[0];
  return {
    market: (tokenMint: PublicKey, collateralMint: PublicKey) => f([enc("market"), tokenMint.toBuffer(), collateralMint.toBuffer()]),
    vault: (market: PublicKey) => f([enc("vault"), market.toBuffer()]),
    user: (market: PublicKey, owner: PublicKey) => f([enc("user"), market.toBuffer(), owner.toBuffer()]),
    order: (market: PublicKey, owner: PublicKey, nonce: number | bigint) => f([enc("order"), market.toBuffer(), owner.toBuffer(), u64le(nonce)]),
    config: () => f([enc("config")]),
    exit: (position: PublicKey, side: "long" | "short") => f([enc("exit"), position.toBuffer(), Buffer.from([side === "long" ? 0 : 1])]),
    position: (market: PublicKey, id: number | bigint | anchor.BN) => f([enc("position"), market.toBuffer(), u64le(id)]),
  };
}
/** Side equity of a matched pair at `price` (same integer math as the program). */
export const equity = (c: bigint, entry: bigint, price: bigint, levBps: bigint, side: "long" | "short"): bigint => payouts(c, entry, price, levBps)[side === "long" ? 0 : 1];
export const programData = () => PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()], BPF_LOADER)[0];

export function toPrice(usd: number): anchor.BN {
  const [i, d = ""] = usd.toFixed(12).split(".");
  return new anchor.BN(i + d.padEnd(12, "0").slice(0, 12));
}
export function fromPrice(p: anchor.BN | bigint): number {
  return Number(BigInt(p.toString())) / 1e12;
}

/** Same integer formula as programs/longtail compute_payouts. Returns [long, short]. */
export function payouts(c: bigint, entry: bigint, price: bigint, levBps: bigint): [bigint, bigint] {
  const up = price >= entry;
  const diff = up ? price - entry : entry - price;
  const mv = levBps * diff;
  const denom = entry * BPS;
  const delta = mv >= denom ? c : (c * mv) / denom;
  const long = up ? c + delta : c - delta;
  return [long, 2n * c - long];
}

export function fmtErr(e: any): string {
  const code = e?.error?.errorCode?.code;
  if (code) return `${code}: ${e.error.errorMessage ?? ""}`;
  const msg = String(e?.message ?? e);
  const m = msg.match(/Error Code: (\w+)\. Error Number: (\d+)\. Error Message: ([^.]*)/);
  if (m) return `${m[1]}: ${m[3]}`;
  const logs: string[] | undefined = e?.logs ?? e?.transactionLogs;
  const l = logs?.find((x) => x.includes("Error Code:"));
  if (l) return l.replace(/^.*Error Code: /, "");
  return msg;
}
