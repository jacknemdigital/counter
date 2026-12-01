import "./globals.css";
import "@solana/wallet-adapter-react-ui/styles.css";
import type { ReactNode } from "react";
import { Inter } from "next/font/google";
import Providers from "../components/Providers";
import Shell from "../components/Shell";
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });
export const metadata = { title: "Counter · devnet, test-USDC", description: "There's always another side. Peer-to-peer long/short markets on long-tail Solana tokens (devnet, test-USDC)." };
export default function RootLayout({ children }: { children: ReactNode }) {
  return (<html lang="en" className={inter.variable}><body><Providers><Shell>{children}</Shell></Providers></body></html>);
}
