import "./globals.css";
import "@solana/wallet-adapter-react-ui/styles.css";
import type { ReactNode } from "react";
import Providers from "../components/Providers";
export const metadata = { title: "Longtail (devnet, test-USDC)" };
export default function RootLayout({ children }: { children: ReactNode }) {
  return (<html lang="en"><body><Providers>{children}</Providers></body></html>);
}
