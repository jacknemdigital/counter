"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useCounter } from "../../components/CounterProvider";
export default function Page() {
  const { markets, loaded } = useCounter(); const router = useRouter();
  useEffect(() => { if (loaded) router.replace(markets[0] ? `/trade/${markets[0].account.tokenMint.toBase58()}` : "/"); }, [loaded, markets, router]);
  return <div className="empty">Loading markets…</div>;
}
