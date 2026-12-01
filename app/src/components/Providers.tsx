"use client";
import { ReactNode, useMemo } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { CLUSTER_URL } from "../lib/client";
import CounterProvider from "./CounterProvider";
export default function Providers({ children }: { children: ReactNode }) {
  const wallets = useMemo(() => [], []); // wallet-standard wallets (Phantom, Solflare, ...) are auto-detected
  return (
    <ConnectionProvider endpoint={CLUSTER_URL}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider><CounterProvider>{children}</CounterProvider></WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
