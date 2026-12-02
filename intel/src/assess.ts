// Orchestrates CoinGecko data + developer identification into a market config.
import { getToken, getPools, getHourlyCandles, CG_SOURCE } from "./coingecko";
import { assess, Assessment } from "./eligibility";
import { identifyDevelopers, DevWallet } from "./developer";
import { MAX_RESTRICTED } from "./constants";

export interface MarketConfig {
  version: 1;
  generatedAt: string;
  source: string;
  tokenMint: string;
  name: string;
  symbol: string;
  assessment: Assessment;
  developers: DevWallet[];
  restricted: string[]; // on-chain list (<= 8), confirmed first
  devNotes: string[];
}

export async function assessMint(mint: string, opts: { skipDev?: boolean; maxSigPages?: number } = {}): Promise<MarketConfig> {
  const token = await getToken(mint);
  const pools = token ? await getPools(mint) : [];
  const top = [...pools].sort((a, b) => b.reserveUsd - a.reserveUsd)[0];
  const candles = top ? await getHourlyCandles(top.address, mint) : [];
  let dev = { wallets: [] as DevWallet[], mintAuthority: null as string | null, freezeAuthority: null as string | null, notes: [] as string[] };
  if (!opts.skipDev) {
    try { dev = await identifyDevelopers(mint, opts.maxSigPages ?? 3); } catch (e: any) { dev.notes.push(`developer lookup failed: ${e.message}`); }
  }
  const a = assess(token, pools, candles, Math.floor(Date.now() / 1000), dev);
  const ranked = [...dev.wallets].sort((x, y) => (x.confidence === y.confidence ? 0 : x.confidence === "confirmed" ? -1 : 1));
  return {
    version: 1, generatedAt: new Date().toISOString(), source: CG_SOURCE, tokenMint: mint,
    name: token?.name ?? "?", symbol: token?.symbol ?? "?", assessment: a, developers: dev.wallets,
    restricted: ranked.slice(0, MAX_RESTRICTED).map((w) => w.address), devNotes: dev.notes,
  };
}
