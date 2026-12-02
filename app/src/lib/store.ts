"use client";
// Tiny localStorage-backed external stores (watchlist, price alerts, notifications). Browser-local only.
import { useSyncExternalStore } from "react";

function mkStore<T>(key: string, init: T) {
  let cache: T = init; let loaded = false; const subs = new Set<() => void>();
  const load = () => {
    if (loaded || typeof window === "undefined") return; loaded = true;
    try { const s = localStorage.getItem(key); if (s) cache = JSON.parse(s); } catch {}
    window.addEventListener("storage", (e) => { if (e.key === key) { try { cache = e.newValue ? JSON.parse(e.newValue) : init; } catch {} subs.forEach((f) => f()); } });
  };
  const get = () => { load(); return cache; };
  const set = (v: T) => { load(); cache = v; try { localStorage.setItem(key, JSON.stringify(v)); } catch {} subs.forEach((f) => f()); };
  const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
  const use = () => useSyncExternalStore(sub, get, () => init);
  return { get, set, use };
}

// Watchlist: token mints.
export const watchStore = mkStore<string[]>("counter.watchlist", []);
export const toggleWatch = (mint: string) => { const w = watchStore.get(); watchStore.set(w.includes(mint) ? w.filter((x) => x !== mint) : [...w, mint]); };

// Price alerts (local only; evaluated while the app is open).
export type PriceAlert = { id: string; mint: string; symbol: string; position: string; side: "long" | "short"; dir: "above" | "below"; price: number; created: number; triggeredAt?: number };
export const alertStore = mkStore<PriceAlert[]>("counter.alerts", []);
export const addAlert = (a: Omit<PriceAlert, "id" | "created">) => alertStore.set([...alertStore.get(), { ...a, id: Math.random().toString(36).slice(2, 10), created: Date.now() }]);
export const removeAlert = (id: string) => alertStore.set(alertStore.get().filter((a) => a.id !== id));

// Notifications (last 30).
export type Notif = { id: string; ts: number; kind: "fill" | "order" | "listing" | "alert"; title: string; body: string; href?: string; exit?: { mint: string; position: string }; read: boolean };
export const notifStore = mkStore<Notif[]>("counter.notifs", []);
const toastSubs = new Set<(n: Notif) => void>();
export const onNotify = (f: (n: Notif) => void) => { toastSubs.add(f); return () => { toastSubs.delete(f); }; };
export function pushNotif(n: Omit<Notif, "id" | "ts" | "read">) {
  const full: Notif = { ...n, id: Math.random().toString(36).slice(2, 10), ts: Date.now(), read: false };
  notifStore.set([full, ...notifStore.get()].slice(0, 30));
  toastSubs.forEach((f) => f(full));
  try { if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification(n.title, { body: n.body }); } catch {}
}
export const canBrowserNotify = () => typeof Notification !== "undefined";
export const askBrowserNotify = async () => { try { if (typeof Notification !== "undefined" && Notification.permission === "default") await Notification.requestPermission(); } catch {} };

export const linkFor = (mint: string, p: Record<string, string> = {}) => {
  const q = new URLSearchParams({ mode: "deriv", ...p });
  return `${typeof window !== "undefined" ? window.location.origin : ""}/trade/${mint}?${q}`;
};
