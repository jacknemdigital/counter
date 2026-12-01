"use client";
import { ReactNode } from "react";
import { X } from "lucide-react";

export function TokenImg({ url, size = 20 }: { url: string | null | undefined; size?: number }) {
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt="" width={size} height={size} style={{ width: size, height: size, borderRadius: "50%", objectFit: "cover", flex: "none" }} loading="lazy" referrerPolicy="no-referrer" />
    : <span className="ph" style={{ width: size, height: size, borderRadius: "50%", background: "var(--elevated)", display: "inline-block", flex: "none" }} />;
}
export type Status = "executable" | "deployed" | "paused" | "eligible" | "watch" | "ineligible" | "insufficient";
export function StatusBadge({ s }: { s: Status }) {
  const m: Record<Status, [string, string, string?]> = {
    executable: ["Executable", "exec", "Deployed, with resting orders or positions for sale you can act on now."],
    deployed: ["Deployed · no orders", "active", "A Counter market exists but nothing is resting. Post the first order."],
    paused: ["Paused", "paused", "Trading is paused (admin or circuit breaker)."],
    eligible: ["Eligible", "elig", "Passes the eligibility screen; not deployed. Eligibility is not safety and not counterparty demand."],
    watch: ["Watch", "watch", "Passes hard checks but has several warnings."],
    ineligible: ["Ineligible", "inelig", "Fails at least one hard eligibility check."],
    insufficient: ["Insufficient data", "insuf", "Not enough reported data to screen."],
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
