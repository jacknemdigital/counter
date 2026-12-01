// Shared helpers for tests, demo CLI and keeper. Kept tiny on purpose.
import * as anchor from "@anchor-lang/core";
import { PublicKey } from "@solana/web3.js";

export const PRICE_SCALE = 1_000_000_000_000n; // USD * 1e12
export const USDC = 1_000_000; // 6 decimals

export const enc = (s: string) => Buffer.from(s);
export const u64le = (n: number | bigint | anchor.BN) => new anchor.BN(n.toString()).toArrayLike(Buffer, "le", 8);

export function pdas(programId: PublicKey) {
  const f = (seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, programId)[0];
  return {
    market: (tokenMint: PublicKey, collateralMint: PublicKey) =>
      f([enc("market"), tokenMint.toBuffer(), collateralMint.toBuffer()]),
    vault: (market: PublicKey) => f([enc("vault"), market.toBuffer()]),
    user: (market: PublicKey, owner: PublicKey) => f([enc("user"), market.toBuffer(), owner.toBuffer()]),
    order: (market: PublicKey, owner: PublicKey, nonce: number | bigint) =>
      f([enc("order"), market.toBuffer(), owner.toBuffer(), u64le(nonce)]),
    position: (market: PublicKey, id: number | bigint | anchor.BN) =>
      f([enc("position"), market.toBuffer(), u64le(id)]),
  };
}

/** Convert a USD float (off-chain display only) into the on-chain fixed-point price. */
export function toPrice(usd: number): anchor.BN {
  // string-based to avoid float error for tiny long-tail prices
  const [i, d = ""] = usd.toFixed(12).split(".");
  return new anchor.BN(i + d.padEnd(12, "0").slice(0, 12));
}

export function fromPrice(p: anchor.BN | bigint): number {
  return Number(BigInt(p.toString())) / 1e12;
}
