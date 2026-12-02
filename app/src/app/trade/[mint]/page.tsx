"use client";
import { Suspense } from "react";
import { useParams } from "next/navigation";
import Trade from "../../../components/Trade";
export default function Page() { const { mint } = useParams<{ mint: string }>(); return <Suspense fallback={null}><Trade mint={mint} /></Suspense>; }
