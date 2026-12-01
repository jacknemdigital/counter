// Stub for @solana-mobile/wallet-adapter-mobile (its @solana/kit dependency tree conflicts with spl-token's; desktop wallets only).
export const SolanaMobileWalletAdapterWalletName = "Solana Mobile Wallet Adapter (disabled)";
export class SolanaMobileWalletAdapter { constructor() { throw new Error("mobile wallet adapter disabled"); } }
export const createDefaultAddressSelector = () => ({});
export const createDefaultAuthorizationResultCache = () => ({});
export const createDefaultWalletNotFoundHandler = () => () => {};
