"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import * as anchor from "@anchor-lang/core";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { PublicKey, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { getAssociatedTokenAddressSync } from "@solana/spl-token";
import idl from "../idl/longtail.json";
import type { Longtail } from "../idl/longtail";
import { pdas, toPrice, fromPrice, payouts, fmtErr, explorerTx, USDC, USDC_MINT_STR, PROGRAM_ID } from "../lib/client";

const BN = anchor.BN;
const SOURCE = "CoinGecko on-chain API / GeckoTerminal";
const usd = (n: number | null | undefined, d = 2) => (n == null ? "n/a" : "$" + n.toLocaleString(undefined, { maximumFractionDigits: d }));
const tu = (n: anchor.BN | bigint) => (Number(n.toString()) / USDC).toLocaleString(undefined, { maximumFractionDigits: 6 });
const sideOf = (s: any) => ("long" in s ? "long" : "short");
type Msg = { kind: "ok" | "err"; text: string; sigs?: string[] } | null;

export default function App() {
  const { connection } = useConnection();
  const wallet = useWallet();
  const owner = wallet.publicKey;
  const [mintIn, setMintIn] = useState("");
  const [assessment, setAssessment] = useState<any>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const [market, setMarket] = useState<any>(null);
  const [marketExists, setMarketExists] = useState<boolean | null>(null);
  const [bal, setBal] = useState<{ sol: number; usdc: number } | null>(null);
  const [user, setUser] = useState<any>(null);
  const [orders, setOrders] = useState<any[]>([]);
  const [positions, setPositions] = useState<any[]>([]);
  const [now, setNow] = useState(Math.floor(Date.now() / 1000));
  const [dep, setDep] = useState("100"); const [wd, setWd] = useState("50");
  const [pSide, setPSide] = useState("long"); const [pColl, setPColl] = useState("50"); const [pLimit, setPLimit] = useState("");
  const [fillAmt, setFillAmt] = useState<Record<string, string>>({});

  const usdcMint = USDC_MINT_STR ? new PublicKey(USDC_MINT_STR) : null;
  const P = useMemo(() => pdas(PROGRAM_ID), []);
  const program = useMemo(() => {
    const w: any = wallet.publicKey && wallet.signTransaction
      ? { publicKey: wallet.publicKey, signTransaction: wallet.signTransaction, signAllTransactions: wallet.signAllTransactions }
      : { publicKey: PublicKey.default, signTransaction: async (t: any) => t, signAllTransactions: async (t: any) => t };
    return new anchor.Program<Longtail>(idl as any, new anchor.AnchorProvider(connection, w, { commitment: "confirmed" }));
  }, [connection, wallet.publicKey, wallet.signTransaction, wallet.signAllTransactions]);

  const tokenMint = useMemo(() => { try { return new PublicKey(mintIn.trim()); } catch { return null; } }, [mintIn]);
  const marketPk = tokenMint && usdcMint ? P.market(tokenMint, usdcMint) : null;
  const price = market ? BigInt(market.price.toString()) : 0n;

  const refresh = useCallback(async () => {
    setNow(Math.floor(Date.now() / 1000));
    try {
      if (owner) {
        const sol = (await connection.getBalance(owner)) / LAMPORTS_PER_SOL;
        let usdc = 0;
        if (usdcMint) { try { usdc = Number((await connection.getTokenAccountBalance(getAssociatedTokenAddressSync(usdcMint, owner))).value.amount) / USDC; } catch {} }
        setBal({ sol, usdc });
      }
      if (!marketPk) { setMarket(null); setMarketExists(null); return; }
      const m = await program.account.market.fetchNullable(marketPk);
      setMarket(m); setMarketExists(!!m);
      if (!m) { setOrders([]); setPositions([]); setUser(null); return; }
      const filter = [{ memcmp: { offset: 8, bytes: marketPk.toBase58() } }];
      const os = await program.account.order.all(filter);
      setOrders(os.filter((o) => !o.account.remaining.isZero()));
      setPositions((await program.account.position.all(filter)));
      setUser(owner ? await program.account.userAccount.fetchNullable(P.user(marketPk, owner)) : null);
    } catch (e) { setMsg({ kind: "err", text: fmtErr(e) }); }
  }, [connection, owner, marketPk?.toBase58(), program]); // eslint-disable-line

  useEffect(() => { refresh(); }, [refresh]);

  const run = async (label: string, f: () => Promise<string[] | void>) => {
    setBusy(true); setMsg(null);
    try { const sigs = (await f()) || []; setMsg({ kind: "ok", text: `${label}: done`, sigs }); await refresh(); }
    catch (e) { setMsg({ kind: "err", text: `${label} failed: ${fmtErr(e)}` }); }
    setBusy(false);
  };
  const api = async (path: string, body: any) => {
    const r = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error || r.statusText); return j;
  };
  const sigsOf = (j: any) => Object.values(j.signatures || (j.sig ? { s: j.sig } : {})) as string[];

  const assess = () => run("Assess", async () => {
    setAssessment(null);
    const r = await fetch(`/api/assess?mint=${encodeURIComponent(mintIn.trim())}`); const j = await r.json();
    if (!r.ok) throw new Error(j.error); setAssessment(j);
  });

  const ownerTok = owner && usdcMint ? getAssociatedTokenAddressSync(usdcMint, owner) : null;
  const userPda = (k: PublicKey) => P.user(marketPk!, k);
  const restricted: string[] = market ? market.restricted.slice(0, market.restrictedCount).map((k: PublicKey) => k.toBase58()) : [];
  const iAmRestricted = !!owner && restricted.includes(owner.toBase58());
  const needWallet = () => { if (!owner || !marketPk) throw new Error("connect wallet and select a market"); return { owner, market: marketPk }; };

  const deposit = () => run("Deposit", async () => { const { owner: o, market } = needWallet();
    return [await program.methods.deposit(new BN(Math.round(Number(dep) * USDC))).accountsPartial({ owner: o, market, user: userPda(o), ownerToken: ownerTok!, vault: P.vault(market) }).rpc()]; });
  const withdraw = () => run("Withdraw", async () => { const { owner: o, market } = needWallet();
    return [await program.methods.withdraw(new BN(Math.round(Number(wd) * USDC))).accountsPartial({ owner: o, market, user: userPda(o), ownerToken: ownerTok!, vault: P.vault(market) }).rpc()]; });
  const place = () => run("Place order", async () => { const { owner: o, market } = needWallet();
    const nonce = Date.now();
    const lim = pLimit.trim() ? toPrice(Number(pLimit)) : new BN(0);
    return [await program.methods.placeOrder(new BN(nonce), pSide === "long" ? { long: {} } : { short: {} }, new BN(Math.round(Number(pColl) * USDC)), lim)
      .accountsPartial({ owner: o, market, user: userPda(o), order: P.order(market, o, nonce) }).rpc()]; });
  const cancel = (ord: any) => run("Cancel", async () => { const { owner: o, market } = needWallet();
    return [await program.methods.cancelOrder().accountsPartial({ owner: o, market, user: userPda(o), order: ord.publicKey }).rpc()]; });
  const fill = (ord: any) => run("Fill", async () => { const { owner: o, market } = needWallet();
    const amt = new BN(Math.round(Number(fillAmt[ord.publicKey.toBase58()] ?? tu(ord.account.remaining).replace(/,/g, "")) * USDC));
    const m = await program.account.market.fetch(market);
    return [await program.methods.fillOrder(amt).accountsPartial({ taker: o, market, order: ord.publicKey, makerUser: userPda(ord.account.owner), takerUser: userPda(o), position: P.position(market, m.positionCount) }).rpc()]; });
  const settle = (pos: any) => run("Settle", async () => { const { owner: o, market } = needWallet();
    const p = pos.account;
    return [await program.methods.settlePosition().accountsPartial({ caller: o, market, position: pos.publicKey, longUser: userPda(p.longOwner), shortUser: userPda(p.shortOwner), rentReceiver: p.rentPayer }).rpc()]; });

  const est = (p: any) => {
    if (!market || price === 0n) return null;
    return payouts(BigInt(p.collateralPerSide.toString()), BigInt(p.entryPrice.toString()), price, BigInt(p.leverageBps));
  };
  const myPositions = positions.filter((p) => owner && (p.account.longOwner.equals(owner) || p.account.shortOwner.equals(owner)));
  const longs = orders.filter((o) => "long" in o.account.side);
  const shorts = orders.filter((o) => "short" in o.account.side);

  const orderTable = (list: any[], title: string) => (
    <div><h2>{title}</h2>
      <table><thead><tr><th>Owner</th><th>Remaining</th><th>Limit</th><th></th></tr></thead><tbody>
        {list.map((o) => { const k = o.publicKey.toBase58(); const mine = owner && o.account.owner.equals(owner); const lim = o.account.limitPrice.toString() === "0" ? "market" : "$" + fromPrice(o.account.limitPrice);
          return (<tr key={k}><td title={o.account.owner.toBase58()}>{o.account.owner.toBase58().slice(0, 6)}…{mine ? " (you)" : ""}</td><td>{tu(o.account.remaining)}</td><td>{lim}</td>
            <td>{mine ? <button disabled={busy} onClick={() => cancel(o)}>Cancel</button> : <>
              <input style={{ width: 70 }} placeholder={tu(o.account.remaining)} value={fillAmt[k] ?? ""} onChange={(e) => setFillAmt({ ...fillAmt, [k]: e.target.value })} />
              <button disabled={busy || !owner} onClick={() => fill(o)}>Fill ({title === "Longs" ? "take short" : "take long"})</button></>}</td></tr>); })}
        {!list.length && <tr><td colSpan={4} className="muted">none</td></tr>}
      </tbody></table></div>);

  const m = assessment?.assessment?.metrics;
  return (
    <main>
      <h1>Longtail</h1>
      <div className="warn">Experimental, devnet only. Collateral is <b>test-USDC</b> (no real value). Fully collateralized peer-to-peer markets: you trade against other users, no protocol liquidity. Identified developer wallets cannot short (enforced on-chain).</div>
      {!USDC_MINT_STR && <div className="err">NEXT_PUBLIC_USDC_MINT is not set; on-chain features disabled.</div>}
      <section>
        <WalletMultiButton />
        {owner && bal && <span> &nbsp; SOL: {bal.sol.toFixed(3)} | test-USDC: {bal.usdc.toLocaleString()}</span>}
        {owner && <> <button disabled={busy} onClick={() => run("Faucet", async () => sigsOf(await api("/api/faucet", { owner: owner.toBase58() })))}>Faucet (500 test-USDC)</button></>}
      </section>
      {msg && <div className={msg.kind === "ok" ? "ok" : "err"}>{msg.text}{msg.sigs?.map((s) => <div key={s}><a href={explorerTx(s)} target="_blank" rel="noreferrer">{s.slice(0, 20)}… (explorer)</a></div>)}</div>}

      <section>
        <h2>Token mint</h2>
        <input style={{ width: "70%" }} placeholder="Solana mainnet token mint" value={mintIn} onChange={(e) => setMintIn(e.target.value)} />
        <button disabled={busy || !tokenMint} onClick={assess}>Assess</button>
        {assessment && (<div>
          <p><b>{assessment.name} ({assessment.symbol})</b> <span className="muted">data: {SOURCE}</span></p>
          <table><tbody>
            <tr><td>Price</td><td>{usd(m.priceUsd, 12)}</td><td>{m.marketCapIsFdv ? "FDV (no market cap reported)" : "Market cap"}</td><td>{usd(m.marketCapUsd, 0)}</td></tr>
            <tr><td>Liquidity</td><td>{usd(m.liquidityUsd, 0)}</td><td>24h volume</td><td>{usd(m.volume24hUsd, 0)}</td></tr>
            <tr><td>Daily volatility</td><td>{m.dailyVol == null ? "n/a" : (m.dailyVol * 100).toFixed(1) + "%"}</td><td>Pools</td><td>{m.poolCount}</td></tr>
          </tbody></table>
          <p><b>Eligible: {assessment.assessment.eligible ? "YES" : "NO"}</b></p>
          {assessment.assessment.reasons.map((r: string) => <div className="err" key={r}>{r}</div>)}
          {assessment.assessment.warnings.map((r: string) => <div className="warn" key={r}>{r}</div>)}
          {assessment.assessment.limits && <p className="muted">Recommended limits: leverage {assessment.assessment.limits.leverageBps / 10000}x, min {assessment.assessment.limits.minCollateralUsdc} / max order {assessment.assessment.limits.maxOrderCollateralUsdc} / max OI {assessment.assessment.limits.maxOpenInterestUsdc} test-USDC, max staleness {assessment.assessment.limits.maxStalenessSecs}s, max price move {assessment.assessment.limits.maxPriceMoveBps / 100}%</p>}
          <h2>Identified developer wallets</h2>
          <table><tbody>{assessment.developers.map((d: any) => <tr key={d.address}><td title={d.address}>{d.address}</td><td>{d.role}</td><td>{d.confidence}</td><td className="muted">{d.evidence}</td></tr>)}
            {!assessment.developers.length && <tr><td className="muted">none identified</td></tr>}</tbody></table>
          {assessment.devNotes?.map((n: string) => <div className="muted" key={n}>{n}</div>)}
          {assessment.assessment.eligible && marketExists === false && <p><button disabled={busy} onClick={() => run("Create market", async () => sigsOf(await api("/api/create-market", { mint: mintIn.trim() })))}>Create market (operator-signed)</button></p>}
        </div>)}
      </section>

      {marketExists && market && (<>
        <section>
          <h2>Market</h2>
          {iAmRestricted && <div className="warn">Identified developer: you may long but not short.</div>}
          {market.paused && <div className="err">Market is PAUSED (price circuit breaker or authority).</div>}
          <table><tbody>
            <tr><td>On-chain price</td><td>{usd(fromPrice(market.price), 12)}</td><td>Last update</td><td>{market.lastPriceTs.toNumber() ? `${now - market.lastPriceTs.toNumber()}s ago` : "never"} (max staleness {market.maxStalenessSecs.toString()}s)</td></tr>
            <tr><td>Leverage</td><td>{market.leverageBps / 10000}x</td><td>Open interest (per side)</td><td>{tu(market.longOpenInterest)} long / {tu(market.shortOpenInterest)} short test-USDC (cap {tu(market.maxOpenInterest)})</td></tr>
            <tr><td>Order min/max</td><td>{tu(market.minCollateral)} / {tu(market.maxOrderCollateral)}</td><td>Positions opened</td><td>{market.positionCount.toString()}</td></tr>
          </tbody></table>
          <p className="muted">Restricted (developer) wallets: {restricted.length ? restricted.join(", ") : "none"}</p>
          <button disabled={busy} onClick={() => run("Refresh price", async () => sigsOf(await api("/api/push-price", { mint: mintIn.trim() })))}>Refresh price (keeper)</button>
          <button disabled={busy} onClick={refresh}>Reload</button>
        </section>

        <section>
          <h2>Account (test-USDC)</h2>
          {!owner ? <p className="muted">Connect a wallet.</p> : <>
            <p>Free: <b>{user ? tu(user.free) : "0"}</b> | Locked: <b>{user ? tu(user.locked) : "0"}</b></p>
            <input value={dep} onChange={(e) => setDep(e.target.value)} /><button disabled={busy} onClick={deposit}>Deposit</button>
            <input value={wd} onChange={(e) => setWd(e.target.value)} /><button disabled={busy} onClick={withdraw}>Withdraw</button></>}
        </section>

        <section>
          <h2>Order book</h2>
          <div className="cols">{orderTable(longs, "Longs")}{orderTable(shorts, "Shorts")}</div>
          <h2 style={{ marginTop: 12 }}>Place order</h2>
          <select value={pSide} onChange={(e) => setPSide(e.target.value)}><option value="long">Long</option><option value="short">Short</option></select>
          <input value={pColl} onChange={(e) => setPColl(e.target.value)} placeholder="collateral (test-USDC)" />
          <input value={pLimit} onChange={(e) => setPLimit(e.target.value)} placeholder="limit price USD (optional)" />
          <button disabled={busy || !owner} onClick={place}>Place order</button>
        </section>

        <section>
          <h2>My positions</h2>
          <table><thead><tr><th>#</th><th>Side</th><th>Collateral/side</th><th>Entry</th><th>Current</th><th>Est. payout (you)</th><th></th></tr></thead><tbody>
            {myPositions.map((p) => { const a = p.account; const isLong = !!owner && a.longOwner.equals(owner); const e = est(p); const exhausted = e && (e[0] === 0n || e[1] === 0n);
              return (<tr key={p.publicKey.toBase58()}><td>{a.id.toString()}</td><td>{isLong ? "long" : "short"}{isLong && a.shortOwner.equals(owner!) ? "/short" : ""}</td><td>{tu(a.collateralPerSide)}</td><td>{usd(fromPrice(a.entryPrice), 12)}</td><td>{usd(fromPrice(market.price), 12)}</td>
                <td>{e ? tu(isLong ? e[0] : e[1]) : "n/a"} test-USDC</td><td><button disabled={busy} onClick={() => settle(p)}>Settle{exhausted ? " (a side is exhausted)" : ""}</button></td></tr>); })}
            {!myPositions.length && <tr><td colSpan={7} className="muted">none</td></tr>}
          </tbody></table>
          {positions.filter((p) => { const e = est(p); return e && (e[0] === 0n || e[1] === 0n) && !myPositions.includes(p); }).map((p) => (
            <div key={p.publicKey.toBase58()} className="muted">Position #{p.account.id.toString()} has an exhausted side; anyone may settle: <button disabled={busy || !owner} onClick={() => settle(p)}>Settle</button></div>))}
        </section>
      </>)}
      {marketExists === false && <p className="muted">No market exists on-chain for this mint + test-USDC yet.</p>}
    </main>
  );
}
