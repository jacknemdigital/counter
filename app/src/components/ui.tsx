"use client";
import { ReactNode } from "react";
import { X } from "lucide-react";

export function TokenImg({ url, size = 20 }: { url: string | null | undefined; size?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt="" width={size} height={size} style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover", flex: "none" }} loading="lazy" referrerPolicy="no-referrer" />
    : <span className="ph" style={{ width: size, height: size, borderRadius: "50%", background: "var(--elevated)", display: "inline-block", flex: "none" }} />;
}
export type Status = "active" | "paused" | "eligible" | "ineligible" | "insufficient";
export function StatusBadge({ s }: { s: Status }) {
  const m: Record<Status, [string, string, string?]> = {
    active: ["Active", "active"], paused: ["Paused", "paused"],
    eligible: ["Eligible*", "elig", "Pre-screen passed; not deployed. Eligibility ≠ counterparty liquidity."],
    ineligible: ["Ineligible", "inelig", "Fails the cheap pre-screen (liquidity, volume, market cap or pool age)."],
    insufficient: ["Insufficient data", "insuf", "Market cap, liquidity or pool age not reported."],
  };
  const [t, c, tip] = m[s];
  return <span className={`badge ${c} ${tip ? "tip" : ""}`} data-tip={tip}>{t}</span>;
}
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="overlay" onClick={onClose}>
      <div className="dialog" onClick={(e) => e.stopPropagation()}>
        <div className="panel-h"><span className="grow">{title}</span><button className="btn sm ghost" onClick={onClose} aria-label="Close"><X size={14} /></button></div>
        <div className="panel-b">{children}</div>
      </div>
    </div>
  );
}
export const Skel = ({ w = "60%" }: { w?: string }) => <div className="skel" style={{ width: w }} />;
