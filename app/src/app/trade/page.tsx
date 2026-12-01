"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useCounter } from "../../components/CounterProvider";
export default function Page() {
  const { markets, loaded } = useCounter(); const router = useRouter();
  useEffect(() => {
    if (!loaded) return;
    let last = ""; try { last = localStorage.getItem("counter.market") ? JSON.parse(localStorage.getItem("counter.market")!) : ""; } catch {}
    const pick = markets.find((m) => m.account.tokenMint.toBase58() === last) ?? markets[0];
    router.replace(pick ? `/trade/${pick.account.tokenMint.toBase58()}` : "/");
  }, [loaded, markets, router]);
  return <div className="empty">Loading markets…</div>;
}
