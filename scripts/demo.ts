// Operator / demo CLI. Works against localnet or devnet.
//   CLUSTER_URL=https://api.devnet.solana.com npm run demo -- <command> [args]
// Commands:
//   create-market <markets/X.json>          create market from a CoinGecko assessment
//   push-price <markets/X.json> [--simulate <usd>]   keeper: push live CoinGecko price (or a LABELED simulated price)
//   full-demo <markets/X.json>              scripted end-to-end lifecycle with 3 test wallets
//   show <markets/X.json>                   print market + user state
//   dev-reject-evidence <markets/X.json>    land the developer-short rejections on-chain (failed txs with signatures)
//   unpause <markets/X.json>                authority clears a circuit-breaker pause after review
import * as anchor from "@anchor-lang/core";
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL, sendAndConfirmTransaction } from "@solana/web3.js";
import { createMint, getOrCreateAssociatedTokenAccount, mintTo, getAccount } from "@solana/spl-token";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import idl from "../target/idl/longtail.json";
import type { Longtail } from "../target/types/longtail";
import { pdas, toPrice, fromPrice, USDC } from "./client";
import { getToken, getPools, CG_SOURCE } from "../intel/src/coingecko";

const BN = anchor.BN;
const URL = process.env.CLUSTER_URL || "http://127.0.0.1:8899";
const CLUSTER = URL.includes("devnet") ? "devnet" : URL.includes("127.0.0.1") || URL.includes("localhost") ? "localnet" : "custom";
const KEYS = path.join(process.cwd(), "keys", CLUSTER);
const DEPLOY_LOG = path.join(process.cwd(), "deployments", `${CLUSTER}.json`);
const conn = new Connection(URL, "confirmed");
const admin = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(path.join(os.homedir(), ".config/solana/id.json"), "utf8"))));
// Keeper = oracle authority + test-USDC mint authority. Kept separate from the upgrade authority so the
// public web app never holds the upgrade key. Defaults to keys/<cluster>/keeper.json if present, else admin.
const KEEPER_FILE = process.env.KEEPER_KEYPAIR || path.join(KEYS, "keeper.json");
const keeper = fs.existsSync(KEEPER_FILE) ? Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(KEEPER_FILE, "utf8")))) : admin;
const provider = new anchor.AnchorProvider(conn, new anchor.Wallet(admin), { commitment: "confirmed" });
const program = new anchor.Program<Longtail>(idl as any, provider);
const P = pdas(program.programId);
const programData = PublicKey.findProgramAddressSync([program.programId.toBuffer()], new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111"))[0];
const explorer = (sig: string) => (CLUSTER === "devnet" ? `https://explorer.solana.com/tx/${sig}?cluster=devnet` : sig);

function loadKey(name: string): Keypair {
  fs.mkdirSync(KEYS, { recursive: true });
  const f = path.join(KEYS, `${name}.json`);
  if (fs.existsSync(f)) return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(f, "utf8"))));
  const k = Keypair.generate();
  fs.writeFileSync(f, JSON.stringify(Array.from(k.secretKey)));
  return k;
}

function log(event: string, data: any) {
  fs.mkdirSync(path.dirname(DEPLOY_LOG), { recursive: true });
  const cur = fs.existsSync(DEPLOY_LOG) ? JSON.parse(fs.readFileSync(DEPLOY_LOG, "utf8")) : { programId: program.programId.toBase58(), events: [] };
  cur.events.push({ at: new Date().toISOString(), event, ...data, ...(data.sig && CLUSTER === "devnet" ? { explorer: explorer(data.sig) } : {}) });
  fs.writeFileSync(DEPLOY_LOG, JSON.stringify(cur, null, 2));
  console.log(`  ✓ ${event}${data.sig ? "  " + explorer(data.sig) : ""}`);
}

/** test-USDC mint for this cluster (created once, admin is mint authority). Clearly NOT real USDC. */
async function testUsdc(): Promise<PublicKey> {
  const f = path.join(KEYS, "test-usdc-mint.txt");
  if (fs.existsSync(f)) return new PublicKey(fs.readFileSync(f, "utf8").trim());
  const mint = await createMint(conn, admin, admin.publicKey, null, 6);
  fs.mkdirSync(KEYS, { recursive: true });
  fs.writeFileSync(f, mint.toBase58());
  log("test-USDC mint created", { mint: mint.toBase58() });
  return mint;
}

const cfgOf = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
async function marketOf(file: string) {
  const cfg = cfgOf(file);
  const usdc = await testUsdc();
  return { cfg, usdc, market: P.market(new PublicKey(cfg.tokenMint), usdc) };
}

async function createMarket(file: string, extraRestricted: PublicKey[] = []) {
  const { cfg, usdc, market } = await marketOf(file);
  const a = cfg.assessment;
  if (!a.eligible) throw new Error(`token not eligible: ${a.reasons.join("; ")}`);
  const L = a.limits;
  if (!(await conn.getAccountInfo(market))) {
    const sig = await program.methods.initializeMarket({
      tokenMint: new PublicKey(cfg.tokenMint), oracleAuthority: keeper.publicKey, leverageBps: L.leverageBps,
      minCollateral: new BN(L.minCollateralUsdc * USDC), maxOrderCollateral: new BN(L.maxOrderCollateralUsdc * USDC),
      maxOpenInterest: new BN(L.maxOpenInterestUsdc * USDC), maxStalenessSecs: new BN(L.maxStalenessSecs),
      maxPriceMoveBps: L.maxPriceMoveBps, refundAfterSecs: new BN(L.refundAfterSecs),
    }).accountsPartial({ authority: admin.publicKey, market, collateralMint: usdc, vault: P.vault(market), programData }).rpc();
    log("market created", { symbol: cfg.symbol, tokenMint: cfg.tokenMint, market: market.toBase58(), sig });
  }
  const restricted = [...extraRestricted.map((k) => k.toBase58()), ...cfg.restricted].slice(0, 8).map((s: string) => new PublicKey(s));
  const sig = await program.methods.setRestricted(restricted).accountsPartial({ authority: admin.publicKey, market }).rpc();
  log("developer restrictions set", { market: market.toBase58(), restricted: restricted.map((k) => k.toBase58()), sig });
  return market;
}

/** Keeper: live CoinGecko price with cross-pool divergence check, or a clearly labeled simulated price. */
async function pushPrice(file: string, simulated?: number) {
  const { cfg, market } = await marketOf(file);
  let usd: number, source: string;
  if (simulated !== undefined) { usd = simulated; source = "SIMULATED"; }
  else {
    const t = await getToken(cfg.tokenMint);
    const pools = (await getPools(cfg.tokenMint)).sort((x, y) => y.reserveUsd - x.reserveUsd);
    if (!t?.priceUsd || !pools[0]?.tokenPriceUsd) throw new Error("no live price; refusing to update");
    const div = Math.abs(t.priceUsd - pools[0].tokenPriceUsd) / Math.min(t.priceUsd, pools[0].tokenPriceUsd);
    if (div > 0.05) throw new Error(`token vs deepest-pool price divergence ${(div * 100).toFixed(1)}%; refusing to update`);
    usd = t.priceUsd; source = `LIVE ${CG_SOURCE}`;
  }
  const sig = await program.methods.updatePrice(toPrice(usd)).accountsPartial({ oracleAuthority: keeper.publicKey, market }).signers([keeper]).rpc();
  log(`price update (${source})`, { symbol: cfg.symbol, usd, sig });
  const m = await program.account.market.fetch(market);
  if (m.paused) console.log("  ! market paused by circuit breaker");
}

async function fund(k: Keypair, usdc: PublicKey, usdcAmt: number) {
  const bal = await conn.getBalance(k.publicKey);
  if (bal < 0.05 * LAMPORTS_PER_SOL) {
    await sendAndConfirmTransaction(conn, new Transaction().add(SystemProgram.transfer({ fromPubkey: admin.publicKey, toPubkey: k.publicKey, lamports: 0.1 * LAMPORTS_PER_SOL })), [admin]);
  }
  const ata = await getOrCreateAssociatedTokenAccount(conn, admin, usdc, k.publicKey);
  if (Number(ata.amount) < usdcAmt * USDC) await mintTo(conn, admin, usdc, ata.address, keeper, usdcAmt * USDC);
  return ata.address;
}

async function fullDemo(file: string) {
  const usdc = await testUsdc();
  const [A, B, DEV] = ["trader-a", "trader-b", "demo-developer"].map(loadKey);
  console.log(`cluster=${CLUSTER} program=${program.programId.toBase58()} test-USDC=${usdc.toBase58()}`);
  console.log(`A=${A.publicKey.toBase58()} B=${B.publicKey.toBase58()} DEV(test wallet registered as developer)=${DEV.publicKey.toBase58()}`);
  const ata: Record<string, PublicKey> = {};
  for (const k of [A, B, DEV]) ata[k.publicKey.toBase58()] = await fund(k, usdc, 1_000);
  const market = await createMarket(file, [DEV.publicKey]);
  await pushPrice(file); // LIVE CoinGecko price as entry
  const m0 = await program.account.market.fetch(market);
  const entry = fromPrice(m0.price);
  const vault0 = (await getAccount(conn, P.vault(market))).amount;

  const call = async (label: string, k: Keypair, b: any) => { const sig = await b.signers([k]).rpc(); log(label, { wallet: k.publicKey.toBase58(), sig }); return sig; };
  const user = (k: Keypair) => P.user(market, k.publicKey);
  for (const k of [A, B, DEV])
    await call("deposit 200 test-USDC", k, program.methods.deposit(new BN(200 * USDC)).accountsPartial({ owner: k.publicKey, market, user: user(k), ownerToken: ata[k.publicKey.toBase58()], vault: P.vault(market) }));

  const nonce = Date.now();
  const orderA = P.order(market, A.publicKey, nonce);
  await call("A places LONG order (100)", A, program.methods.placeOrder(new BN(nonce), { long: {} }, new BN(100 * USDC), new BN(0)).accountsPartial({ owner: A.publicKey, market, user: user(A), order: orderA }));
  let m = await program.account.market.fetch(market);
  const pos1 = P.position(market, m.positionCount);
  await call("B fills as SHORT (100) -> matched position", B, program.methods.fillOrder(new BN(100 * USDC)).accountsPartial({ taker: B.publicKey, market, order: orderA, makerUser: user(A), takerUser: user(B), position: pos1 }));

  const orderDev = P.order(market, DEV.publicKey, nonce + 1);
  await call("DEVELOPER places LONG order (50) - allowed", DEV, program.methods.placeOrder(new BN(nonce + 1), { long: {} }, new BN(50 * USDC), new BN(0)).accountsPartial({ owner: DEV.publicKey, market, user: user(DEV), order: orderDev }));
  try {
    await program.methods.placeOrder(new BN(nonce + 2), { short: {} }, new BN(10 * USDC), new BN(0)).accountsPartial({ owner: DEV.publicKey, market, user: user(DEV), order: P.order(market, DEV.publicKey, nonce + 2) }).signers([DEV]).rpc();
    throw new Error("UNEXPECTED: developer short succeeded");
  } catch (e: any) {
    const code = e.error?.errorCode?.code ?? e.message;
    if (!String(code).includes("DeveloperShortForbidden")) throw e;
    log("DEVELOPER SHORT order rejected on-chain", { error: code });
  }
  // A short order filled by DEV would make DEV short: also rejected
  const orderA2 = P.order(market, A.publicKey, nonce + 3);
  await call("A places LONG order (10)", A, program.methods.placeOrder(new BN(nonce + 3), { long: {} }, new BN(10 * USDC), new BN(0)).accountsPartial({ owner: A.publicKey, market, user: user(A), order: orderA2 }));
  try {
    m = await program.account.market.fetch(market);
    await program.methods.fillOrder(new BN(10 * USDC)).accountsPartial({ taker: DEV.publicKey, market, order: orderA2, makerUser: user(A), takerUser: user(DEV), position: P.position(market, m.positionCount) }).signers([DEV]).rpc();
    throw new Error("UNEXPECTED: developer took short side");
  } catch (e: any) {
    const code = e.error?.errorCode?.code ?? e.message;
    if (!String(code).includes("DeveloperShortForbidden")) throw e;
    log("DEVELOPER taking SHORT side of a fill rejected on-chain", { error: code });
  }
  await call("A cancels unmatched order", A, program.methods.cancelOrder().accountsPartial({ owner: A.publicKey, market, user: user(A), order: orderA2 }));
  // B takes the other side of DEV's long so the developer holds a real long position
  m = await program.account.market.fetch(market);
  const pos2 = P.position(market, m.positionCount);
  await call("B fills DEV's long as SHORT (50)", B, program.methods.fillOrder(new BN(50 * USDC)).accountsPartial({ taker: B.publicKey, market, order: orderDev, makerUser: user(DEV), takerUser: user(B), position: pos2 }));

  // SIMULATED -60% move (clearly labeled), then settle
  await pushPrice(file, entry * 0.4);
  if ((await program.account.market.fetch(market)).paused) {
    const sig = await program.methods.setPaused(false).accountsPartial({ authority: admin.publicKey, market }).rpc();
    log("authority reviewed simulated move and unpaused", { sig });
  }
  const settle = async (label: string, k: Keypair, pos: PublicKey) => {
    const p = await program.account.position.fetch(pos);
    await call(label, k, program.methods.settlePosition().accountsPartial({ caller: k.publicKey, market, position: pos, longUser: P.user(market, p.longOwner), shortUser: P.user(market, p.shortOwner), rentReceiver: p.rentPayer }));
  };
  await settle("A settles position #1 at simulated -60%", A, pos1);
  await settle("DEVELOPER closes long position #2", DEV, pos2);

  const out: any = {};
  let total = 0n;
  for (const [n, k] of [["A", A], ["B", B], ["DEV", DEV]] as [string, Keypair][]) {
    const u = await program.account.userAccount.fetch(user(k));
    out[n] = { free: u.free.toNumber() / USDC, locked: u.locked.toNumber() / USDC };
    total += BigInt(u.free.toString()) + BigInt(u.locked.toString());
  }
  const vault = (await getAccount(conn, P.vault(market))).amount;
  console.log("balances (test-USDC):", JSON.stringify(out));
  console.log(`vault=${Number(vault) / USDC} sum(user balances)=${Number(total) / USDC} deposited this run=${(Number(vault - vault0)) / USDC}`);
  if (total !== vault) throw new Error("CONSERVATION VIOLATED");
  log("demo complete: collateral conserved, protocol contributed 0", { balances: out, vault: Number(vault) / USDC });
}


/** Submit with preflight disabled so a rejected tx lands on-chain and has a verifiable signature. */
async function landRejected(label: string, builder: any, signer: Keypair) {
  const tx = await builder.transaction();
  tx.feePayer = signer.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  tx.sign(signer);
  const sig = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: true });
  await conn.confirmTransaction(sig, "confirmed");
  const res = await conn.getTransaction(sig, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
  const errLog = (res?.meta?.logMessages ?? []).find((l) => l.includes("Error Code")) ?? JSON.stringify(res?.meta?.err);
  if (!res?.meta?.err) throw new Error(`UNEXPECTED: ${label} succeeded`);
  log(`${label} (failed on-chain as expected)`, { sig, error: errLog });
}

async function devRejectEvidence(file: string) {
  const { market } = await marketOf(file);
  const [A, DEV] = ["trader-a", "demo-developer"].map(loadKey);
  const user = (k: Keypair) => P.user(market, k.publicKey);
  const n = Date.now();
  await landRejected("DEVELOPER SHORT order", program.methods.placeOrder(new BN(n), { short: {} }, new BN(10 * USDC), new BN(0))
    .accountsPartial({ owner: DEV.publicKey, market, user: user(DEV), order: P.order(market, DEV.publicKey, n) }), DEV);
  const orderA = P.order(market, A.publicKey, n + 1);
  const sig = await program.methods.placeOrder(new BN(n + 1), { long: {} }, new BN(10 * USDC), new BN(0)).accountsPartial({ owner: A.publicKey, market, user: user(A), order: orderA }).signers([A]).rpc();
  log("A places LONG order (10)", { sig });
  const m = await program.account.market.fetch(market);
  await landRejected("DEVELOPER fills A's long (would be SHORT)", program.methods.fillOrder(new BN(10 * USDC))
    .accountsPartial({ taker: DEV.publicKey, market, order: orderA, makerUser: user(A), takerUser: user(DEV), position: P.position(market, m.positionCount) }), DEV);
  const c = await program.methods.cancelOrder().accountsPartial({ owner: A.publicKey, market, user: user(A), order: orderA }).signers([A]).rpc();
  log("A cancels order", { sig: c });
}

async function show(file: string) {
  const { market } = await marketOf(file);
  const m = await program.account.market.fetch(market);
  console.log(JSON.stringify({ market: market.toBase58(), price: fromPrice(m.price), paused: m.paused, longOI: m.longOpenInterest.toNumber() / USDC, positions: m.positionCount.toNumber(), restricted: m.restricted.slice(0, m.restrictedCount).map((k) => k.toBase58()) }, null, 2));
}

(async () => {
  const [cmd, file, ...rest] = process.argv.slice(2);
  if (cmd === "create-market") await createMarket(file);
  else if (cmd === "push-price") await pushPrice(file, rest[0] === "--simulate" ? Number(rest[1]) : undefined);
  else if (cmd === "full-demo") await fullDemo(file);
  else if (cmd === "show") await show(file);
  else if (cmd === "dev-reject-evidence") await devRejectEvidence(file);
  else if (cmd === "set-oracle") {
    // hand a market's oracle authority to the keeper key (all other params unchanged)
    const { market } = await marketOf(file);
    const m = await program.account.market.fetch(market);
    const sig = await program.methods.updateMarketParams({ tokenMint: m.tokenMint, oracleAuthority: keeper.publicKey, leverageBps: m.leverageBps, minCollateral: m.minCollateral, maxOrderCollateral: m.maxOrderCollateral, maxOpenInterest: m.maxOpenInterest, maxStalenessSecs: m.maxStalenessSecs, maxPriceMoveBps: m.maxPriceMoveBps, refundAfterSecs: m.refundAfterSecs }).accountsPartial({ authority: admin.publicKey, market }).rpc();
    log("oracle authority moved to keeper", { market: market.toBase58(), keeper: keeper.publicKey.toBase58(), sig });
  }
  else if (cmd === "unpause") { const { market } = await marketOf(file); log("authority unpaused market after review", { sig: await program.methods.setPaused(false).accountsPartial({ authority: admin.publicKey, market }).rpc() }); }
  else console.log("commands: create-market | push-price [--simulate usd] | full-demo | show  <markets/X.json>");
})().catch((e) => { console.error(e); process.exit(1); });
