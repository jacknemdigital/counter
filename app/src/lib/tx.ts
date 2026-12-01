// Transaction builders (instruction/account wiring unchanged from the original App.tsx) + error mapping.
import * as anchor from "@anchor-lang/core";
import { PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { Longtail } from "../idl/longtail";
import { pdas, toPrice, USDC } from "./client";

const BN = anchor.BN;
export type Ctx = { program: anchor.Program<Longtail>; P: ReturnType<typeof pdas>; owner: PublicKey; usdcMint: PublicKey };
const amt = (n: number) => new BN(Math.round(n * USDC));

export const txs = {
  deposit: (c: Ctx, market: PublicKey, n: number) =>
    c.program.methods.deposit(amt(n)).accountsPartial({ owner: c.owner, market, user: c.P.user(market, c.owner), ownerToken: getAssociatedTokenAddressSync(c.usdcMint, c.owner), vault: c.P.vault(market) }).rpc(),
  withdraw: (c: Ctx, market: PublicKey, n: number) =>
    c.program.methods.withdraw(amt(n)).accountsPartial({ owner: c.owner, market, user: c.P.user(market, c.owner), ownerToken: getAssociatedTokenAddressSync(c.usdcMint, c.owner), vault: c.P.vault(market) }).rpc(),
  placeOrder: (c: Ctx, market: PublicKey, side: "long" | "short", coll: number, limitUsd: number | null) => {
    const nonce = Date.now();
    const lim = limitUsd != null ? toPrice(limitUsd) : new BN(0);
    return c.program.methods.placeOrder(new BN(nonce), side === "long" ? { long: {} } : { short: {} }, amt(coll), lim)
      .accountsPartial({ owner: c.owner, market, user: c.P.user(market, c.owner), order: c.P.order(market, c.owner, nonce) }).rpc();
  },
  cancelOrder: (c: Ctx, market: PublicKey, order: PublicKey) =>
    c.program.methods.cancelOrder().accountsPartial({ owner: c.owner, market, user: c.P.user(market, c.owner), order }).rpc(),
  fillOrder: async (c: Ctx, market: PublicKey, ord: { publicKey: PublicKey; account: any }, n: number) => {
    const m = await c.program.account.market.fetch(market);
    return c.program.methods.fillOrder(amt(n)).accountsPartial({ taker: c.owner, market, order: ord.publicKey, makerUser: c.P.user(market, ord.account.owner), takerUser: c.P.user(market, c.owner), position: c.P.position(market, m.positionCount) }).rpc();
  },
  settle: (c: Ctx, market: PublicKey, pos: { publicKey: PublicKey; account: any }) => {
    const p = pos.account;
    return c.program.methods.settlePosition().accountsPartial({ caller: c.owner, market, position: pos.publicKey, longUser: c.P.user(market, p.longOwner), shortUser: c.P.user(market, p.shortOwner), rentReceiver: p.rentPayer }).rpc();
  },
};

const MAP: [RegExp, string][] = [
  [/User rejected|rejected the request|WalletSignTransactionError/i, "Request rejected in wallet."],
  [/InsufficientFreeCollateral/, "Not enough free collateral in this market. Deposit more test-USDC first."],
  [/StalePrice/, "The on-chain reference price is stale. Refresh the price, then retry."],
  [/MarketPaused/, "This market is paused."],
  [/DeveloperShortForbidden/, "Identified developer wallets cannot take short exposure (enforced by the program)."],
  [/OrderOverfill/, "Amount exceeds what remains on that order."],
  [/SelfMatch|ConstraintDuplicateMutableAccount|DuplicateMutable/, "You can't fill your own order."],
  [/LimitPriceNotMet/, "The reference price doesn't satisfy that order's limit price."],
  [/OpenInterestCap/, "This would exceed the market's open interest cap."],
  [/BelowMinimum/, "Amount is below the market minimum."],
  [/AboveMaximum/, "Amount is above the market maximum per order."],
  [/NotAuthorizedToSettle/, "Only a counterparty can settle, unless one side's payout is already 0."],
];
export function mapError(raw: string): string {
  for (const [re, msg] of MAP) if (re.test(raw)) return msg;
  return raw.length > 160 ? raw.slice(0, 160) + "…" : raw;
}
