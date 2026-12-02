"use client";
// Notifier (diffs successive chain snapshots while the app is open) + bell menu + toasts.
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Bell as BellIcon, X, Trash2 } from "lucide-react";
import { useCounter } from "./CounterProvider";
import { alertStore, watchStore, notifStore, onNotify, pushNotif, removeAlert, toggleWatch, askBrowserNotify, canBrowserNotify, Notif } from "../lib/store";
import { fromPrice } from "../lib/client";
import { fmtAmt, fmtPrice, short, ago } from "../lib/format";
import { tu, isLongSide, sideName } from "../lib/market";

export function Notifier() {
  const { owner, markets, orders, listings, positions, activity, loaded, now } = useCounter();
  const alerts = alertStore.use(); const watch = watchStore.use();
  const prev = useRef<{ owner: string; mine: Map<string, { rem: bigint; market: string; side: string }>; seen: Set<string>; myListings: Map<string, { position: string; side: "long" | "short"; market: string }> } | null>(null);
  const symOf = (market: string) => { const m = markets.find((x) => x.publicKey.toBase58() === market); return m ? short(m.account.tokenMint.toBase58()) : "market"; };
  const mintOf = (market: string) => markets.find((x) => x.publicKey.toBase58() === market)?.account.tokenMint.toBase58() ?? "";
  const actRef = useRef(activity); actRef.current = activity;

  // chain diffs
  useEffect(() => {
    if (!loaded) return;
    const me = owner?.toBase58() ?? "";
    const mine = new Map<string, { rem: bigint; market: string; side: string }>();
    const seen = new Set<string>();
    for (const o of orders) { const k = o.publicKey.toBase58(); seen.add(k); if (me && o.account.owner.toBase58() === me) mine.set(k, { rem: BigInt(o.account.remaining.toString()), market: o.account.market.toBase58(), side: sideName(o.account.side) }); }
    const myListings = new Map<string, { position: string; side: "long" | "short"; market: string }>();
    for (const l of listings) if (me && l.account.seller.toBase58() === me) myListings.set(l.publicKey.toBase58(), { position: l.account.position.toBase58(), side: sideName(l.account.side), market: l.account.market.toBase58() });
    const p = prev.current;
    if (p && p.owner === me) {
      const recent = (re: RegExp) => actRef.current.some((a) => a.ok && re.test(a.label) && Date.now() - a.ts < 90_000);
      for (const [k, o] of p.mine) {
        const cur = mine.get(k);
        if (cur && cur.rem < o.rem) pushNotif({ kind: "fill", title: "Your order was filled", body: `${o.side === "long" ? "Long" : "Short"} order on ${symOf(o.market)}: ${fmtAmt(Number(o.rem - cur.rem) / 1e6, 4)} filled, ${fmtAmt(Number(cur.rem) / 1e6, 4)} remaining.`, href: `/trade/${mintOf(o.market)}?mode=deriv` });
        else if (!cur && !recent(/Cancel order/)) pushNotif({ kind: "fill", title: "Your order was fully filled", body: `${o.side === "long" ? "Long" : "Short"} order on ${symOf(o.market)} is no longer resting.`, href: `/trade/${mintOf(o.market)}?mode=deriv` });
      }
      for (const [k, l] of p.myListings) {
        if (myListings.has(k) || recent(/Cancel listing/)) continue;
        const pos = positions.find((x) => x.publicKey.toBase58() === l.position);
        const holder = pos ? (l.side === "long" ? pos.account.longOwner : pos.account.shortOwner).toBase58() : null;
        if (pos && holder !== me) pushNotif({ kind: "listing", title: "Your listed side was purchased", body: `Your ${l.side} on ${symOf(l.market)} was bought at the mark.`, href: `/trade/${mintOf(l.market)}?mode=deriv` });
      }
      for (const o of orders) {
        const k = o.publicKey.toBase58(); if (p.seen.has(k) || o.account.owner.toBase58() === me) continue;
        const mt = mintOf(o.account.market.toBase58());
        if (mt && watch.includes(mt)) pushNotif({ kind: "order", title: `New ${isLongSide(o.account.side) ? "long" : "short"} order on watched market`, body: `${symOf(o.account.market.toBase58())}: ${fmtAmt(tu(o.account.remaining), 4)} test-USDC resting.`, href: `/trade/${mt}?mode=deriv&side=${sideName(o.account.side)}&order=${k}` });
      }
    }
    prev.current = { owner: me, mine, seen, myListings };
  }, [orders, listings, positions, loaded, owner]); // eslint-disable-line

  // price alerts
  useEffect(() => {
    if (!loaded) return;
    let changed = false;
    const next = alerts.map((a) => {
      if (a.triggeredAt) return a;
      const m = markets.find((x) => x.account.tokenMint.toBase58() === a.mint)?.account;
      if (!m || m.price.isZero()) return a;
      const px = fromPrice(m.price);
      if (a.dir === "above" ? px >= a.price : px <= a.price) {
        changed = true;
        pushNotif({ kind: "alert", title: `Price alert: ${a.symbol}`, body: `Reference price ${fmtPrice(px)} is ${a.dir} your ${fmtPrice(a.price)} alert on your ${a.side}. Alert only: nothing was executed.`, exit: { mint: a.mint, position: a.position }, href: `/trade/${a.mint}?mode=deriv&exit=${a.position}` });
        return { ...a, triggeredAt: Date.now() };
      }
      return a;
    });
    if (changed) alertStore.set(next);
  }, [markets, loaded, alerts]); // eslint-disable-line
  return null;
}

export function Toasts() {
  const [list, setList] = useState<Notif[]>([]);
  const router = useRouter();
  useEffect(() => onNotify((n) => { setList((l) => [...l, n].slice(-3)); setTimeout(() => setList((l) => l.filter((x) => x.id !== n.id)), 9000); }), []);
  if (!list.length) return null;
  return (
    <div className="ntoasts" aria-live="polite">
      {list.map((n) => (
        <div key={n.id} className="ntoast" role="status">
          <div className="row"><b className="grow">{n.title}</b><button className="btn sm ghost" aria-label="Dismiss" onClick={() => setList((l) => l.filter((x) => x.id !== n.id))}><X size={12} /></button></div>
          <div className="t2">{n.body}</div>
          {n.exit && <div className="row" style={{ marginTop: 6 }}><button className="btn sm" onClick={() => { setList([]); router.push(n.href!); }}>Exit now</button><span className="muted small">Opens the sell / settle flow</span></div>}
          {!n.exit && n.href && <button className="btn sm ghost" onClick={() => { setList([]); router.push(n.href!); }}>View</button>}
        </div>))}
    </div>);
}

export function Bell() {
  const router = useRouter();
  const { now, markets } = useCounter();
  const notifs = notifStore.use(); const alerts = alertStore.use(); const watch = watchStore.use();
  const [open, setOpen] = useState(false);
  const [perm, setPerm] = useState<string>("default");
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (canBrowserNotify()) setPerm(Notification.permission); }, [open]);
  useEffect(() => { const h = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); }; document.addEventListener("mousedown", h); return () => document.removeEventListener("mousedown", h); }, []);
  const unread = notifs.filter((n) => !n.read).length;
  const go = (href: string) => { setOpen(false); router.push(href); };
  return (
    <div className="mdrop" ref={box}>
      <button className="btn icon ghost" style={{ position: "relative" }} aria-label={`Notifications${unread ? ` (${unread} new)` : ""}`} aria-haspopup="true" aria-expanded={open}
        onClick={() => { setOpen(!open); if (!open) notifStore.set(notifs.map((n) => ({ ...n, read: true }))); }}>
        <BellIcon size={15} />{unread > 0 && <span className="bdot num">{unread}</span>}</button>
      {open && (
        <div className="sdrop nmenu" role="menu">
          <div className="small muted" style={{ padding: "4px 8px" }}>In-app only while Counter is open. Alerts never execute trades.</div>
          {canBrowserNotify() && perm !== "granted" && <div style={{ padding: "2px 8px 6px" }}>{perm === "denied" ? <span className="muted small">Browser notifications are blocked in this browser.</span> : <button className="btn sm" onClick={async () => { await askBrowserNotify(); setPerm(Notification.permission); }}>Enable browser notifications</button>}</div>}
          <div className="subtle-h">Recent</div>
          {notifs.length ? notifs.slice(0, 8).map((n) => (
            <div key={n.id} className="si" style={{ flexDirection: "column", alignItems: "stretch", gap: 2 }} onClick={() => n.href && go(n.href)}>
              <div className="row"><b style={{ fontWeight: 600 }} className="grow">{n.title}</b><span className="muted small">{ago(Math.floor(n.ts / 1000), now)}</span></div>
              <span className="t2 small">{n.body}</span>
              {n.exit && <span><button className="btn sm" onClick={(e) => { e.stopPropagation(); go(n.href!); }}>Exit now</button></span>}
            </div>)) : <div className="muted small" style={{ padding: "2px 8px 6px" }}>No notifications yet.</div>}
          <div className="subtle-h">Price alerts ({alerts.filter((a) => !a.triggeredAt).length} active)</div>
          {alerts.length ? alerts.map((a) => (
            <div key={a.id} className="si"><span className="grow small">{a.symbol} {a.side} · {a.dir} {fmtPrice(a.price)}{a.triggeredAt ? " · triggered" : ""}</span>
              <button className="btn sm ghost" aria-label="Delete alert" onClick={() => removeAlert(a.id)}><Trash2 size={12} /></button></div>)) : <div className="muted small" style={{ padding: "2px 8px 6px" }}>Set alerts from a position&apos;s Alert button.</div>}
          <div className="subtle-h">Watchlist ({watch.length})</div>
          {watch.length ? watch.map((mt) => { const listed = markets.some((x) => x.account.tokenMint.toBase58() === mt); return (
            <div key={mt} className="si" onClick={() => go(`/trade/${mt}`)}><span className="grow small mono">{short(mt)}</span>{!listed && <span className="muted small">no market</span>}
              <button className="btn sm ghost" aria-label="Remove from watchlist" onClick={(e) => { e.stopPropagation(); toggleWatch(mt); }}><X size={12} /></button></div>); }) : <div className="muted small" style={{ padding: "2px 8px 6px" }}>Star a token on its trade page.</div>}
        </div>)}
    </div>);
}
