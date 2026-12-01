// Transaction builders (instructions sent via the wallet with sendTransaction) + error mapping.
import * as anchor from "@anchor-lang/core";
import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import type { Longtail } from "../idl/longtail";
import { pdas, toPrice, USDC } from "./client";

const BN = anchor.BN;
export type Ctx = {
  program: anchor.Program<Longtail>; P: ReturnType<typeof pdas>; owner: PublicKey; usdcMint: PublicKey;
  /** Sign + submit one transaction; resolves after confirmation with its signature. */
  send: (ixs: TransactionInstruction[]) => Promise<string>;
};
type Acc = { publicKey: PublicKey; account: any };
const amt = (n: number) => new BN(Math.round(n * USDC));
const sideArg = (s: "long" | "short") => (s === "long" ? { long: {} } : { short: {} });
export const MAX_FILLS_PER_TX = 3;

export const txs = {
  deposit: async (c: Ctx, market: PublicKey, n: number) =>
    c.send([await c.program.methods.deposit(amt(n)).accountsPartial({ owner: c.owner, market, user: c.P.user(market, c.owner), ownerToken: getAssociatedTokenAddressSync(c.usdcMint, c.owner), vault: c.P.vault(market) }).instruction()]),
  withdraw: async (c: Ctx, market: PublicKey, n: number) =>
    c.send([await c.program.methods.withdraw(amt(n)).accountsPartial({ owner: c.owner, market, user: c.P.user(market, c.owner), ownerToken: getAssociatedTokenAddressSync(c.usdcMint, c.owner), vault: c.P.vault(market) }).instruction()]),
  placeOrder: async (c: Ctx, market: PublicKey, side: "long" | "short", coll: number, limitUsd: number | null) => {
    const nonce = Date.now();
    const lim = limitUsd != null ? toPrice(limitUsd) : new BN(0);
    return c.send([await c.program.methods.placeOrder(new BN(nonce), sideArg(side), amt(coll), lim)
      .accountsPartial({ owner: c.owner, market, user: c.P.user(market, c.owner), order: c.P.order(market, c.owner, nonce) }).instruction()]);
  },
  cancelOrder: async (c: Ctx, market: PublicKey, order: PublicKey) =>
    c.send([await c.program.methods.cancelOrder().accountsPartial({ owner: c.owner, market, user: c.P.user(market, c.owner), order }).instruction()]),
  /** Fill several resting orders; batches up to 3 fill_order instructions per transaction. Position PDAs use positionCount + i. */
  fillMany: async (c: Ctx, market: PublicKey, fills: { ord: Acc; amount: number }[], positionCount: number) => {
    const ixs: TransactionInstruction[] = [];
    for (let i = 0; i < fills.length; i++) {
      const { ord, amount } = fills[i];
      ixs.push(await c.program.methods.fillOrder(amt(amount)).accountsPartial({
        taker: c.owner, market, order: ord.publicKey, makerUser: c.P.user(market, ord.account.owner), takerUser: c.P.user(market, c.owner), position: c.P.position(market, positionCount + i),
      }).instruction());
    }
    const sigs: string[] = [];
    for (let i = 0; i < ixs.length; i += MAX_FILLS_PER_TX) sigs.push(await c.send(ixs.slice(i, i + MAX_FILLS_PER_TX)));
    return sigs;
  },
  settle: async (c: Ctx, market: PublicKey, pos: Acc) => {
    const p = pos.account;
    return c.send([await c.program.methods.settlePosition().accountsPartial({ caller: c.owner, market, position: pos.publicKey, longUser: c.P.user(market, p.longOwner), shortUser: c.P.user(market, p.shortOwner), rentReceiver: p.rentPayer }).instruction()]);
  },
  listExit: async (c: Ctx, pos: Acc, side: "long" | "short", minProceeds: number) =>
    c.send([await c.program.methods.listExit(sideArg(side), amt(minProceeds)).accountsPartial({ seller: c.owner, position: pos.publicKey, listing: c.P.exit(pos.publicKey, side) }).instruction()]),
  cancelExit: async (c: Ctx, listing: PublicKey) =>
    c.send([await c.program.methods.cancelExit().accountsPartial({ seller: c.owner, listing }).instruction()]),
  /** maxCost in micro-units (bigint). */
  takeExit: async (c: Ctx, market: PublicKey, lst: Acc, maxCostMicro: bigint) =>
    c.send([await c.program.methods.takeExit(new BN(maxCostMicro.toString())).accountsPartial({
      buyer: c.owner, market, position: lst.account.position, listing: lst.publicKey, sellerWallet: lst.account.seller,
      sellerUser: c.P.user(market, lst.account.seller), buyerUser: c.P.user(market, c.owner),
    }).instruction()]),
  split: async (c: Ctx, market: PublicKey, pos: Acc, n: number, positionCount: number) =>
    c.send([await c.program.methods.splitPosition(amt(n)).accountsPartial({
      caller: c.owner, market, position: pos.publicKey, newPosition: c.P.position(market, positionCount),
      longUser: c.P.user(market, pos.account.longOwner), shortUser: c.P.user(market, pos.account.shortOwner),
    }).instruction()]),
  commitLock: async (c: Ctx, pos: Acc, untilTs: number) =>
    c.send([await c.program.methods.commitLock(new BN(untilTs)).accountsPartial({ owner: c.owner, position: pos.publicKey }).instruction()]),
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
  [/NotSideOwner/, "You don't hold that side of the position."],
  [/LockActive/, "The long is under a voluntary commitment lock."],
  [/EquityTooLow/, "Side equity is below 25% of collateral; it cannot be transferred."],
  [/ProceedsBelowMinimum/, "Exit proceeds are below the seller's minimum."],
  [/CostAboveMaximum/, "Exit cost rose above your maximum (price moved). Retry."],
  [/InvalidLock/, "Invalid lock time (must extend the current lock, at most 365 days)."],
  // stale client state: the order/listing/position changed between the cached view and the transaction
  [/AccountNotInitialized|AccountDidNotDeserialize|ConstraintSeeds|0xbc4|0xbbb|0x7d6|already in use|ConstraintHasOne|ConstraintAddress/i,
    "The market changed since it loaded (an order or listing was filled, cancelled or another trade landed first). Nothing was executed. The view has been refreshed; review and retry."],
  [/block height exceeded|Blockhash not found|expired/i, "The transaction expired before confirmation. Nothing was executed; please retry."],
];
export function mapError(raw: string): string {
  for (const [re, msg] of MAP) if (re.test(raw)) return msg;
  return raw.length > 160 ? raw.slice(0, 160) + "…" : raw;
}
