export const compactUsd = (n: number | null | undefined) => {
  if (n == null || !isFinite(n)) return "—";
  const a = Math.abs(n);
  if (a >= 1e9) return "$" + (n / 1e9).toFixed(2) + "B";
  if (a >= 1e6) return "$" + (n / 1e6).toFixed(2) + "M";
  if (a >= 1e3) return "$" + (n / 1e3).toFixed(1) + "k";
  return "$" + n.toFixed(0);
};
export const fmtPrice = (n: number | null | undefined) => {
  if (n == null || !isFinite(n)) return "—";
  if (n === 0) return "$0";
  if (n >= 1000) return "$" + n.toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (n >= 1) return "$" + n.toFixed(4).replace(/\.?0+$/, "");
  if (n >= 0.01) return "$" + n.toFixed(5).replace(/0+$/, "");
  if (n >= 0.0001) return "$" + n.toPrecision(4);
  // compact notation for tiny prices: $0.0₇1558 = 0.00000001558 (subscript = total zeros after the decimal point)
  const zeros = Math.floor(-Math.log10(n));
  const sig = Math.min(9999, Math.round(n * Math.pow(10, zeros + 4))).toString().padStart(4, "0");
  const sub = String(zeros).split("").map((d) => "₀₁₂₃₄₅₆₇₈₉"[Number(d)]).join("");
  return `$0.0${sub}${sig}`;
};
export const fmtPct = (n: number | null | undefined) => (n == null ? "—" : (n >= 0 ? "+" : "") + n.toFixed(2) + "%");
export const fmtAmt = (n: number, d = 2) => n.toLocaleString(undefined, { maximumFractionDigits: d });
export const short = (a: string) => a.slice(0, 4) + "…" + a.slice(-4);
export const ago = (ts: number, now: number) => {
  if (!ts) return "never";
  const s = Math.max(0, now - ts);
  if (s < 60) return s + "s ago";
  if (s < 3600) return Math.floor(s / 60) + "m ago";
  if (s < 86400) return Math.floor(s / 3600) + "h ago";
  return Math.floor(s / 86400) + "d ago";
};
export const isMint = (s: string) => /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(s.trim());
