import * as anchor from "@anchor-lang/core";
import { Program } from "@anchor-lang/core";
import { Keypair, PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { createMint, getOrCreateAssociatedTokenAccount, mintTo, getAccount, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { expect } from "chai";
import { Longtail } from "../target/types/longtail";
import { pdas, toPrice, USDC } from "../scripts/client";

const BN = anchor.BN;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("longtail", () => {
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const program = anchor.workspace.longtail as Program<Longtail>;
  const conn = provider.connection;
  const admin = (provider.wallet as anchor.Wallet).payer;
  const P = pdas(program.programId);
  const programData = PublicKey.findProgramAddressSync([program.programId.toBuffer()], new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111"))[0];

  let usdc: PublicKey;
  const oracle = Keypair.generate();
  const [A, B, C, DEV, EVE] = [0, 1, 2, 3, 4].map(() => Keypair.generate());
  const ata: Record<string, PublicKey> = {};
  let nonce = 0;

  const params = (tokenMint: PublicKey, o: Partial<any> = {}) => ({
    tokenMint,
    oracleAuthority: oracle.publicKey,
    leverageBps: 10_000,
    minCollateral: new BN(1 * USDC),
    maxOrderCollateral: new BN(1_000 * USDC),
    maxOpenInterest: new BN(10_000 * USDC),
    maxStalenessSecs: new BN(600),
    maxPriceMoveBps: 9_000,
    refundAfterSecs: new BN(3600),
    ...o,
  });

  async function airdrop(k: PublicKey) {
    const sig = await conn.requestAirdrop(k, 10 * LAMPORTS_PER_SOL);
    await conn.confirmTransaction(sig, "confirmed");
  }

  async function createMarket(o: Partial<any> = {}) {
    const tokenMint = Keypair.generate().publicKey; // reference token id (mainnet mint in prod)
    const market = P.market(tokenMint, usdc);
    await program.methods.initializeMarket(params(tokenMint, o))
      .accountsPartial({ authority: admin.publicKey, market, collateralMint: usdc, vault: P.vault(market), programData })
      .rpc();
    return market;
  }

  const setPrice = (market: PublicKey, usd: number) =>
    program.methods.updatePrice(toPrice(usd)).accountsPartial({ oracleAuthority: oracle.publicKey, market }).signers([oracle]).rpc();

  const deposit = (market: PublicKey, k: Keypair, amt: number) =>
    program.methods.deposit(new BN(amt * USDC))
      .accountsPartial({ owner: k.publicKey, market, user: P.user(market, k.publicKey), ownerToken: ata[k.publicKey.toBase58()], vault: P.vault(market) })
      .signers([k]).rpc();

  async function place(market: PublicKey, k: Keypair, side: "long" | "short", amt: number, limit = 0) {
    const n = nonce++;
    const order = P.order(market, k.publicKey, n);
    await program.methods.placeOrder(new BN(n), side === "long" ? { long: {} } : { short: {} }, new BN(amt * USDC), new BN(limit))
      .accountsPartial({ owner: k.publicKey, market, user: P.user(market, k.publicKey), order })
      .signers([k]).rpc();
    return order;
  }

  async function fill(market: PublicKey, k: Keypair, order: PublicKey, amt: number) {
    const m = await program.account.market.fetch(market);
    const o = await program.account.order.fetch(order);
    const position = P.position(market, m.positionCount);
    await program.methods.fillOrder(new BN(amt * USDC))
      .accountsPartial({ taker: k.publicKey, market, order, makerUser: P.user(market, o.owner), takerUser: P.user(market, k.publicKey), position })
      .signers([k]).rpc();
    return position;
  }

  async function settle(market: PublicKey, k: Keypair, position: PublicKey, method: "settlePosition" | "refundStalePosition" = "settlePosition") {
    const p = await program.account.position.fetch(position);
    await (program.methods as any)[method]()
      .accountsPartial({ caller: k.publicKey, market, position, longUser: P.user(market, p.longOwner), shortUser: P.user(market, p.shortOwner), rentReceiver: p.rentPayer })
      .signers([k]).rpc();
  }

  const user = (market: PublicKey, k: Keypair) => program.account.userAccount.fetch(P.user(market, k.publicKey));
  const usd = (bn: anchor.BN) => bn.toNumber() / USDC;

  async function expectErr(p: Promise<any>, code: string) {
    try { await p; } catch (e: any) {
      const s = e.error?.errorCode?.code ?? e.message ?? String(e);
      expect(String(s) + String(e.logs ?? "")).to.include(code);
      return;
    }
    expect.fail(`expected ${code}`);
  }

  /** Invariant: vault balance == sum(free + locked) of all users in this market. */
  async function checkConservation(market: PublicKey) {
    const vault = await getAccount(conn, P.vault(market));
    const users = await program.account.userAccount.all([{ memcmp: { offset: 8 + 32, bytes: market.toBase58() } }]);
    const sum = users.reduce((s, u) => s + BigInt(u.account.free.toString()) + BigInt(u.account.locked.toString()), 0n);
    expect(sum.toString()).to.eq(vault.amount.toString());
    return vault.amount;
  }

  before(async () => {
    for (const k of [A, B, C, DEV, EVE, oracle]) await airdrop(k.publicKey);
    usdc = await createMint(conn, admin, admin.publicKey, null, 6); // devnet/localnet test-USDC
    for (const k of [A, B, C, DEV, EVE]) {
      const a = await getOrCreateAssociatedTokenAccount(conn, admin, usdc, k.publicKey);
      ata[k.publicKey.toBase58()] = a.address;
      await mintTo(conn, admin, usdc, a.address, admin, 10_000 * USDC);
    }
  });

  it("Phase 1: full matched lifecycle conserves collateral; protocol contributes zero", async () => {
    const m = await createMarket();
    expect((await getAccount(conn, P.vault(m))).amount).to.eq(0n);
    await setPrice(m, 0.001);
    await deposit(m, A, 100);
    await deposit(m, B, 100);
    const o = await place(m, A, "long", 100);
    const pos = await fill(m, B, o, 100);
    expect(usd((await user(m, A)).locked)).to.eq(100);
    expect(usd((await user(m, B)).locked)).to.eq(100);
    expect(usd((await user(m, B)).free)).to.eq(0);
    expect(await checkConservation(m)).to.eq(200n * BigInt(USDC));
    // withdrawing locked collateral is impossible
    await expectErr(program.methods.withdraw(new BN(1)).accountsPartial({ owner: A.publicKey, market: m, user: P.user(m, A.publicKey), ownerToken: ata[A.publicKey.toBase58()], vault: P.vault(m) }).signers([A]).rpc(), "InsufficientFreeCollateral");
    await setPrice(m, 0.0004); // -60%
    await settle(m, A, pos);
    expect(usd((await user(m, A)).free)).to.eq(40);
    expect(usd((await user(m, B)).free)).to.eq(160);
    expect(usd((await user(m, A)).locked)).to.eq(0);
    await checkConservation(m);
    for (const [k, amt] of [[A, 40], [B, 160]] as [Keypair, number][]) {
      await program.methods.withdraw(new BN(amt * USDC)).accountsPartial({ owner: k.publicKey, market: m, user: P.user(m, k.publicKey), ownerToken: ata[k.publicKey.toBase58()], vault: P.vault(m) }).signers([k]).rpc();
    }
    expect((await getAccount(conn, P.vault(m))).amount).to.eq(0n); // every unit paid out came from traders
    const mk = await program.account.market.fetch(m);
    expect(mk.longOpenInterest.toNumber()).to.eq(0);
  });

  it("rejects fills without sufficient opposing collateral", async () => {
    const m = await createMarket();
    await setPrice(m, 1);
    await deposit(m, A, 100);
    await deposit(m, B, 50);
    const o = await place(m, A, "short", 100);
    await expectErr(fill(m, B, o, 100), "InsufficientFreeCollateral");
    await expectErr(place(m, B, "long", 60), "InsufficientFreeCollateral");
    await checkConservation(m);
  });

  it("partial fills, no overfill/double fill, cancellation refunds, self-match blocked", async () => {
    const m = await createMarket();
    await setPrice(m, 2);
    for (const k of [A, B, C]) await deposit(m, k, 200);
    const o = await place(m, A, "long", 100);
    await expectErr(fill(m, A, o, 10), "Duplicate"); // Anchor duplicate-mutable guard fires before SelfMatch
    await fill(m, B, o, 40);
    await expectErr(fill(m, C, o, 61), "OrderOverfill");
    await fill(m, C, o, 60);
    await expectErr(fill(m, C, o, 1), "OrderOverfill");
    // fully filled order can be closed by its owner (rent recovered, no accounting change)
    const before = await user(m, A);
    await program.methods.cancelOrder().accountsPartial({ owner: A.publicKey, market: m, user: P.user(m, A.publicKey), order: o }).signers([A]).rpc();
    const after = await user(m, A);
    expect(after.free.toString()).to.eq(before.free.toString());
    expect(after.openOrders).to.eq(0);
    const o2 = await place(m, A, "long", 50);
    await expectErr(program.methods.cancelOrder().accountsPartial({ owner: B.publicKey, market: m, user: P.user(m, B.publicKey), order: o2 }).signers([B]).rpc(), "");
    await program.methods.cancelOrder().accountsPartial({ owner: A.publicKey, market: m, user: P.user(m, A.publicKey), order: o2 }).signers([A]).rpc();
    const a = await user(m, A);
    expect(usd(a.free)).to.eq(100);
    expect(usd(a.locked)).to.eq(100);
    await expectErr(fill(m, B, o2, 10), ""); // closed order cannot be filled
    await checkConservation(m);
  });

  it("developer: long allowed, short rejected on every path, closing long allowed", async () => {
    const m = await createMarket();
    await setPrice(m, 0.5);
    for (const k of [A, B, DEV]) await deposit(m, k, 300);
    // A's short order is placed BEFORE DEV is flagged (tests flag-after-order path)
    const preShort = await place(m, A, "short", 50);
    await expectErr(program.methods.setRestricted([DEV.publicKey]).accountsPartial({ authority: EVE.publicKey, market: m }).signers([EVE]).rpc(), "Unauthorized");
    await program.methods.setRestricted([DEV.publicKey]).accountsPartial({ authority: admin.publicKey, market: m }).rpc();

    const devLong = await place(m, DEV, "long", 100);           // dev long order: OK
    const pos = await fill(m, B, devLong, 100);                  // B takes short: OK
    await expectErr(place(m, DEV, "short", 10), "DeveloperShortForbidden");      // dev short order
    const aLong = await place(m, A, "long", 10);
    await expectErr(fill(m, DEV, aLong, 10), "DeveloperShortForbidden");        // dev taking short side
    const devShortBefore = preShort; // DEV filling a short order = DEV goes long: allowed
    await fill(m, DEV, devShortBefore, 50);
    // dev closes the long
    await setPrice(m, 0.6);
    await settle(m, DEV, pos);
    expect(usd((await user(m, DEV)).free)).to.eq(300 - 100 - 50 + 120);
    await checkConservation(m);
  });

  it("developer-flagged maker's pre-existing short order cannot be filled", async () => {
    const m = await createMarket();
    await setPrice(m, 1);
    for (const k of [A, DEV]) await deposit(m, k, 100);
    const devShort = await place(m, DEV, "short", 50); // not yet flagged
    await program.methods.setRestricted([DEV.publicKey]).accountsPartial({ authority: admin.publicKey, market: m }).rpc();
    await expectErr(fill(m, A, devShort, 50), "DeveloperShortForbidden");
    // dev can still cancel and recover collateral
    await program.methods.cancelOrder().accountsPartial({ owner: DEV.publicKey, market: m, user: P.user(m, DEV.publicKey), order: devShort }).signers([DEV]).rpc();
    expect(usd((await user(m, DEV)).free)).to.eq(100);
  });

  it("large moves are bounded; exhausted positions are liquidatable by anyone, others are not", async () => {
    const m = await createMarket({ leverageBps: 20_000, maxPriceMoveBps: 60_000 });
    await setPrice(m, 1);
    for (const k of [A, B]) await deposit(m, k, 100);
    const p1 = await fill(m, B, await place(m, A, "long", 50), 50);
    const p2 = await fill(m, B, await place(m, A, "long", 50), 50);
    await setPrice(m, 1.1);
    await expectErr(settle(m, EVE, p1), "NotAuthorizedToSettle");
    await setPrice(m, 6); // +500%, 2x leverage => long capped at 2C
    await settle(m, EVE, p1); // short exhausted -> permissionless
    await setPrice(m, 0.000001); // ~-100% gap
    await settle(m, EVE, p2); // long exhausted
    expect(usd((await user(m, A)).free)).to.eq(100); // 100 + 0
    expect(usd((await user(m, B)).free)).to.eq(100); // 0 + 100
    await checkConservation(m);
  });

  it("oracle: unauthorized updates rejected, jumps pause, stale prices block, abandoned oracle refunds", async () => {
    await expectErr(program.methods.updatePrice(toPrice(1)).accountsPartial({ oracleAuthority: EVE.publicKey, market: await createMarket() }).signers([EVE]).rpc(), "Unauthorized");

    const m = await createMarket({ maxPriceMoveBps: 5_000 });
    await setPrice(m, 1);
    for (const k of [A, B]) await deposit(m, k, 100);
    const pos = await fill(m, B, await place(m, A, "long", 50), 50);
    const o = await place(m, A, "long", 10);
    await setPrice(m, 1.6); // +60% > 50% => pause
    expect((await program.account.market.fetch(m)).paused).to.eq(true);
    await expectErr(fill(m, B, o, 10), "MarketPaused");
    await expectErr(settle(m, A, pos), "MarketPaused");
    await expectErr(program.methods.setPaused(false).accountsPartial({ authority: EVE.publicKey, market: m }).signers([EVE]).rpc(), "Unauthorized");
    await program.methods.setPaused(false).accountsPartial({ authority: admin.publicKey, market: m }).rpc();
    await settle(m, A, pos);

    // pause-forever cannot freeze funds: refund opens after refund_after_secs of pause
    const pz = await createMarket({ maxStalenessSecs: new BN(5), refundAfterSecs: new BN(12) });
    await setPrice(pz, 1);
    for (const k of [A, B]) await deposit(pz, k, 20);
    const pp = await fill(pz, B, await place(pz, A, "long", 20), 20);
    await program.methods.setPaused(true).accountsPartial({ authority: admin.publicKey, market: pz }).rpc();
    await expectErr(settle(pz, EVE, pp, "refundStalePosition"), "OracleNotAbandoned");
    await sleep(7000);
    await setPrice(pz, 1.01); // oracle stays fresh: only the pause duration can unlock the refund
    await sleep(7000);
    await settle(pz, EVE, pp, "refundStalePosition");
    await checkConservation(pz);

    const s = await createMarket({ maxStalenessSecs: new BN(5), refundAfterSecs: new BN(12) });
    await setPrice(s, 1);
    for (const k of [A, B]) await deposit(s, k, 100);
    const sp = await fill(s, B, await place(s, A, "long", 40), 40);
    const so = await place(s, A, "long", 10);
    await sleep(7000);
    await expectErr(fill(s, B, so, 10), "StalePrice");
    await expectErr(settle(s, A, sp), "StalePrice");
    await expectErr(settle(s, EVE, sp, "refundStalePosition"), "OracleNotAbandoned");
    await sleep(7000);
    await settle(s, EVE, sp, "refundStalePosition");
    expect(usd((await user(s, A)).free)).to.eq(100 - 10);
    expect(usd((await user(s, B)).free)).to.eq(100);
    await checkConservation(s);
  });

  it("only the upgrade authority can create markets (no PDA squatting)", async () => {
    const tokenMint = Keypair.generate().publicKey;
    const market = P.market(tokenMint, usdc);
    await expectErr(program.methods.initializeMarket({ ...params(tokenMint), oracleAuthority: EVE.publicKey })
      .accountsPartial({ authority: EVE.publicKey, market, collateralMint: usdc, vault: P.vault(market), programData })
      .signers([EVE]).rpc(), "Unauthorized");
  });

  it("rejects refund windows longer than 30 days", async () => {
    await expectErr(createMarket({ refundAfterSecs: new BN(31 * 86400) }), "InvalidParams");
  });

  it("markets are isolated; users cannot withdraw others' collateral", async () => {
    const m1 = await createMarket();
    const m2 = await createMarket();
    await deposit(m1, A, 100);
    await deposit(m2, B, 100);
    // A tries to drain m2's vault using its m1 balance
    await expectErr(program.methods.withdraw(new BN(50 * USDC)).accountsPartial({ owner: A.publicKey, market: m2, user: P.user(m1, A.publicKey), ownerToken: ata[A.publicKey.toBase58()], vault: P.vault(m2) }).signers([A]).rpc(), "");
    // A tries m1 balance with m2 vault
    await expectErr(program.methods.withdraw(new BN(50 * USDC)).accountsPartial({ owner: A.publicKey, market: m1, user: P.user(m1, A.publicKey), ownerToken: ata[A.publicKey.toBase58()], vault: P.vault(m2) }).signers([A]).rpc(), "");
    // EVE tries to withdraw B's balance to EVE's wallet
    await expectErr(program.methods.withdraw(new BN(50 * USDC)).accountsPartial({ owner: EVE.publicKey, market: m2, user: P.user(m2, B.publicKey), ownerToken: ata[EVE.publicKey.toBase58()], vault: P.vault(m2) }).signers([EVE]).rpc(), "");
    // admin cannot change params to a different token / cannot touch funds (no such instruction)
    expect((await getAccount(conn, P.vault(m2))).amount).to.eq(100n * BigInt(USDC));
    await checkConservation(m1);
    await checkConservation(m2);
  });
});
