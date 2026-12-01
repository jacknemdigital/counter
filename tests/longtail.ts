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
  const config = PublicKey.findProgramAddressSync([Buffer.from("config")], program.programId)[0];
  const CREATOR = Keypair.generate(); // delegated market creator (the keeper service in production)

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
    await program.methods.initializeMarket(params(tokenMint, o), [])
      .accountsPartial({ authority: admin.publicKey, market, collateralMint: usdc, vault: P.vault(market), config })
      .rpc();
    return market;
  }

  const setPrice = (market: PublicKey, usd: number) =>
    program.methods.updatePrice(toPrice(usd), 0, 2).accountsPartial({ oracleAuthority: oracle.publicKey, market }).signers([oracle]).rpc();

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
    for (const k of [A, B, C, DEV, EVE, oracle, CREATOR]) await airdrop(k.publicKey);
    usdc = await createMint(conn, admin, admin.publicKey, null, 6); // devnet/localnet test-USDC
    // config can only be created by the upgrade authority
    await expectErr(program.methods.initializeConfig(EVE.publicKey).accountsPartial({ authority: EVE.publicKey, config, collateralMint: usdc, programData }).signers([EVE]).rpc(), "Unauthorized");
    await program.methods.initializeConfig(CREATOR.publicKey).accountsPartial({ authority: admin.publicKey, config, collateralMint: usdc, programData }).rpc();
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
    await expectErr(program.methods.updatePrice(toPrice(1), 0, 1).accountsPartial({ oracleAuthority: EVE.publicKey, market: await createMarket() }).signers([EVE]).rpc(), "Unauthorized");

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

  it("market creation: only admin or delegated creator; creator cannot administer; collateral fixed by config", async () => {
    const tokenMint = Keypair.generate().publicKey;
    const market = P.market(tokenMint, usdc);
    await expectErr(program.methods.initializeMarket({ ...params(tokenMint), oracleAuthority: EVE.publicKey }, [])
      .accountsPartial({ authority: EVE.publicKey, market, collateralMint: usdc, vault: P.vault(market), config })
      .signers([EVE]).rpc(), "Unauthorized");
    // delegated creator can create; market authority is the config admin, not the creator
    await program.methods.initializeMarket(params(tokenMint), [DEV.publicKey])
      .accountsPartial({ authority: CREATOR.publicKey, market, collateralMint: usdc, vault: P.vault(market), config })
      .signers([CREATOR]).rpc();
    const m = await program.account.market.fetch(market);
    expect(m.authority.toBase58()).to.eq(admin.publicKey.toBase58());
    expect(m.createdBy.toBase58()).to.eq(CREATOR.publicKey.toBase58());
    expect(m.restrictedCount).to.eq(1); // creator supplies the assessed developer list at creation
    await expectErr(program.methods.setRestricted([]).accountsPartial({ authority: CREATOR.publicKey, market }).signers([CREATOR]).rpc(), "Unauthorized");
    await expectErr(program.methods.setPaused(true).accountsPartial({ authority: CREATOR.publicKey, market }).signers([CREATOR]).rpc(), "Unauthorized");
    // duplicate canonical market impossible (PDA already exists)
    await expectErr(program.methods.initializeMarket(params(tokenMint), [DEV.publicKey])
      .accountsPartial({ authority: CREATOR.publicKey, market, collateralMint: usdc, vault: P.vault(market), config })
      .signers([CREATOR]).rpc(), "");
    // wrong collateral mint rejected
    const fake = await createMint(conn, admin, admin.publicKey, null, 6);
    const t2 = Keypair.generate().publicKey; const m2 = P.market(t2, fake);
    await expectErr(program.methods.initializeMarket(params(t2), [])
      .accountsPartial({ authority: CREATOR.publicKey, market: m2, collateralMint: fake, vault: P.vault(m2), config })
      .signers([CREATOR]).rpc(), "InvalidParams");
    // only admin may rotate the creator
    await expectErr(program.methods.setMarketCreator(EVE.publicKey).accountsPartial({ admin: EVE.publicKey, config }).signers([EVE]).rpc(), "Unauthorized");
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
  // ------------------------------------------------------------ V2: exits, splits, locks
  const listingPda = (position: PublicKey, side: "long" | "short") =>
    PublicKey.findProgramAddressSync([Buffer.from("exit"), position.toBuffer(), Buffer.from([side === "long" ? 0 : 1])], program.programId)[0];
  const listExit = (k: Keypair, position: PublicKey, side: "long" | "short", minProceeds = 0) =>
    program.methods.listExit(side === "long" ? { long: {} } : { short: {} }, new BN(minProceeds * USDC))
      .accountsPartial({ seller: k.publicKey, position, listing: listingPda(position, side) }).signers([k]).rpc();
  async function takeExit(m: PublicKey, k: Keypair, position: PublicKey, side: "long" | "short", maxCost = 1e9) {
    const listing = listingPda(position, side);
    const l = await program.account.exitListing.fetch(listing);
    return program.methods.takeExit(new BN(Math.round(maxCost * USDC)))
      .accountsPartial({ buyer: k.publicKey, market: m, position, listing, sellerWallet: l.seller, sellerUser: P.user(m, l.seller), buyerUser: P.user(m, k.publicKey) })
      .signers([k]).rpc();
  }

  it("V2 transfer at mark: seller realizes equity, counterparty entitlement unchanged, conservation holds", async () => {
    const m = await createMarket();
    await setPrice(m, 1);
    for (const k of [A, B, C]) await deposit(m, k, 300);
    const pos = await fill(m, B, await place(m, A, "long", 100), 100); // A long, B short, 100 each
    await setPrice(m, 1.2); // long equity 120
    await listExit(A, pos, "long", 119);
    await expectErr(takeExit(m, C, pos, "long", 119), "CostAboveMaximum");
    await takeExit(m, C, pos, "long", 121);
    let a = await user(m, A), c = await user(m, C), b = await user(m, B);
    expect(usd(a.free)).to.eq(300 - 100 + 120); expect(usd(a.locked)).to.eq(0); expect(a.openPositions).to.eq(0);
    expect(usd(c.free)).to.eq(300 - 120); expect(usd(c.locked)).to.eq(100);
    expect(usd(b.locked)).to.eq(100); // counterparty untouched
    expect((await program.account.position.fetch(pos)).longOwner.toBase58()).to.eq(C.publicKey.toBase58());
    await checkConservation(m);
    await setPrice(m, 0.9); // final: long 90, short 110 (same as if A had kept it)
    await settle(m, B, pos);
    c = await user(m, C); b = await user(m, B);
    expect(usd(b.free)).to.eq(300 - 100 + 110); // B gets exactly its original entitlement
    expect(usd(c.free)).to.eq(300 - 120 + 90);  // C: paid 120, received 90
    await checkConservation(m);
  });

  it("V2 transfer guards: developer cannot buy a short, equity floor, self/counterparty, stale listing, paused market", async () => {
    const m = await createMarket({ leverageBps: 20_000 });
    await program.methods.setRestricted([DEV.publicKey]).accountsPartial({ authority: admin.publicKey, market: m }).rpc();
    await setPrice(m, 1);
    for (const k of [A, B, C, DEV]) await deposit(m, k, 300);
    const pos = await fill(m, B, await place(m, A, "long", 100), 100);
    await listExit(B, pos, "short");
    await expectErr(takeExit(m, DEV, pos, "short"), "DeveloperShortForbidden");
    await expectErr(takeExit(m, A, pos, "short"), "SelfMatch"); // counterparty can't hold both sides
    await expectErr(listExit(C, pos, "long"), "NotSideOwner");
    await listExit(A, pos, "long");
    await takeExit(m, DEV, pos, "long"); // developer may BUY a long
    await setPrice(m, 1.4); // 2x: long 180, short 20 (< 25 floor)
    await expectErr(takeExit(m, C, pos, "short"), "EquityTooLow");
    await setPrice(m, 1.1);
    // stale listing: A listed long but no longer owns it (DEV does)
    const p2 = await fill(m, B, await place(m, A, "long", 50), 50);
    await listExit(A, p2, "long");
    await program.methods.setPaused(true).accountsPartial({ authority: admin.publicKey, market: m }).rpc();
    await expectErr(takeExit(m, C, p2, "long"), "MarketPaused");
    await program.methods.setPaused(false).accountsPartial({ authority: admin.publicKey, market: m }).rpc();
    await settle(m, A, p2); // position closed while listed
    await expectErr(takeExit(m, C, p2, "long"), ""); // listing orphaned: cannot be taken
    await program.methods.cancelExit().accountsPartial({ seller: A.publicKey, listing: listingPda(p2, "long") }).signers([A]).rpc();
    await checkConservation(m);
  });

  it("V2 split enables partial exits; rounding-neutral; conservation holds", async () => {
    const m = await createMarket();
    await setPrice(m, 1);
    for (const k of [A, B, C]) await deposit(m, k, 300);
    const pos = await fill(m, B, await place(m, A, "long", 100), 100);
    const mk = await program.account.market.fetch(m);
    const newPos = P.position(m, mk.positionCount);
    await expectErr(program.methods.splitPosition(new BN(40 * USDC)).accountsPartial({ caller: C.publicKey, market: m, position: pos, newPosition: newPos, longUser: P.user(m, A.publicKey), shortUser: P.user(m, B.publicKey) }).signers([C]).rpc(), "NotSideOwner");
    await program.methods.splitPosition(new BN(40 * USDC)).accountsPartial({ caller: A.publicKey, market: m, position: pos, newPosition: newPos, longUser: P.user(m, A.publicKey), shortUser: P.user(m, B.publicKey) }).signers([A]).rpc();
    expect(usd((await program.account.position.fetch(pos)).collateralPerSide)).to.eq(60);
    expect(usd((await program.account.position.fetch(newPos)).collateralPerSide)).to.eq(40);
    expect(usd((await user(m, A)).locked)).to.eq(100);
    await setPrice(m, 1.25);
    await listExit(A, newPos, "long"); await takeExit(m, C, newPos, "long"); // exit 40 of 100
    expect(usd((await user(m, A)).free)).to.eq(200 + 50); // 40 * 1.25
    await settle(m, A, pos); await settle(m, B, newPos);
    expect(usd((await user(m, A)).free)).to.eq(250 + 75); // remaining 60 * 1.25
    expect(usd((await user(m, B)).free)).to.eq(200 + 45 + 30);
    await checkConservation(m);
  });

  it("V2 developer commitment lock: holder cannot close/transfer early; counterparty keeps settle right", async () => {
    const m = await createMarket();
    await program.methods.setRestricted([DEV.publicKey]).accountsPartial({ authority: admin.publicKey, market: m }).rpc();
    await setPrice(m, 1);
    for (const k of [B, DEV]) await deposit(m, k, 200);
    const pos = await fill(m, B, await place(m, DEV, "long", 100), 100);
    const now = Math.floor(Date.now() / 1000);
    await expectErr(program.methods.commitLock(new BN(now + 3600)).accountsPartial({ owner: B.publicKey, position: pos }).signers([B]).rpc(), "NotSideOwner");
    await program.methods.commitLock(new BN(now + 3600)).accountsPartial({ owner: DEV.publicKey, position: pos }).signers([DEV]).rpc();
    await expectErr(program.methods.commitLock(new BN(now + 1800)).accountsPartial({ owner: DEV.publicKey, position: pos }).signers([DEV]).rpc(), "InvalidLock"); // cannot shorten
    await expectErr(settle(m, DEV, pos), "LockActive");
    await expectErr(listExit(DEV, pos, "long"), "LockActive");
    await setPrice(m, 0.8);
    await settle(m, B, pos); // counterparty right preserved
    expect(usd((await user(m, DEV)).free)).to.eq(100 + 80);
    await checkConservation(m);
  });
  it("V2 adversarial: locks survive splits and pre-lock listings; restrictions hold after transfers", async () => {
    const m = await createMarket();
    await program.methods.setRestricted([DEV.publicKey]).accountsPartial({ authority: admin.publicKey, market: m }).rpc();
    await setPrice(m, 1);
    for (const k of [A, B, C, DEV]) await deposit(m, k, 300);
    const pos = await fill(m, B, await place(m, DEV, "long", 100), 100); // DEV long, B short
    await listExit(DEV, pos, "long"); // listed BEFORE committing
    const now = Math.floor(Date.now() / 1000);
    await program.methods.commitLock(new BN(now + 3600)).accountsPartial({ owner: DEV.publicKey, position: pos }).signers([DEV]).rpc();
    await expectErr(takeExit(m, C, pos, "long"), "LockActive"); // pre-lock listing cannot bypass the lock
    // counterparty splits the locked position: the new piece inherits the lock
    const mk = await program.account.market.fetch(m);
    const piece = P.position(m, mk.positionCount);
    await program.methods.splitPosition(new BN(30 * USDC)).accountsPartial({ caller: B.publicKey, market: m, position: pos, newPosition: piece, longUser: P.user(m, DEV.publicKey), shortUser: P.user(m, B.publicKey) }).signers([B]).rpc();
    expect((await program.account.position.fetch(piece)).lockUntil.toNumber()).to.eq(now + 3600);
    await expectErr(listExit(DEV, piece, "long"), "LockActive");
    await expectErr(settle(m, DEV, piece), "LockActive");
    // B's short pieces can be transferred, but never to the developer
    await listExit(B, piece, "short");
    await expectErr(takeExit(m, DEV, piece, "short"), "SelfMatch"); // DEV is this piece's long: cannot hold both sides (dev-buys-short is covered above)
    await takeExit(m, A, piece, "short");
    // entitlement: DEV's long on both pieces still pays exactly per the original terms
    await setPrice(m, 1.1);
    await settle(m, B, pos); await settle(m, A, piece);
    expect(usd((await user(m, DEV)).free)).to.be.closeTo(200 + 110, 0.000002); // 70*1.1 + 30*1.1, <=1 micro-unit per split
    await checkConservation(m);
  });
});
