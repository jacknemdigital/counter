"use client";
import { useParams } from "next/navigation";
import Trade from "../../../components/Trade";
export default function Page() { const { mint } = useParams<{ mint: string }>(); return <Trade mint={mint} />; }
