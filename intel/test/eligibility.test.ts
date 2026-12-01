import { expect } from "chai";
import { assess, dailyVolatility } from "../src/eligibility";

const NOW = 1_800_000_000;
const token = (o: any = {}) => ({ mint: "M", name: "T", symbol: "T", decimals: 6, priceUsd: 0.01, marketCapUsd: 5e6, fdvUsd: 6e6, reserveUsd: 4e5, volume24hUsd: 2e5, ...o });
const pool = (o: any = {}) => ({ address: "P1", name: "T/SOL", dex: "raydium", reserveUsd: 3e5, volume24hUsd: 1e5, tokenPriceUsd: 0.01, createdAt: new Date((NOW - 30 * 86400) * 1000).toISOString(), isBase: true, ...o });
// deterministic hourly candles with alternating +/- moves of size m
const candles = (n = 168, m = 0.01, endAge = 600) =>
  Array.from({ length: n }, (_, i) => { const c = 0.01 * (i % 2 ? 1 + m : 1); return { t: NOW - endAge - (n - 1 - i) * 3600, o: c, h: c, l: c, c, v: 1 }; });

describe("eligibility engine", () => {
  it("accepts a healthy long-tail token and produces conservative limits", () => {
    const a = assess(token(), [pool(), pool({ address: "P2", reserveUsd: 1e5, tokenPriceUsd: 0.0101 })], candles(), NOW);
    expect(a.eligible, a.reasons.join()).to.eq(true);
    expect(a.limits!.leverageBps).to.be.at.most(20_000);
    expect(a.limits!.maxOrderCollateralUsdc).to.eq(4000); // 1% of $400k
    expect(a.limits!.maxOpenInterestUsdc).to.eq(20000); // 5% of $400k
  });
  it("rejects thin liquidity, low volume, young pools, stale data", () => {
    const a = assess(token({ volume24hUsd: 100 }), [pool({ reserveUsd: 1000, createdAt: new Date((NOW - 86400) * 1000).toISOString() })], candles(168, 0.01, 5 * 3600), NOW);
    expect(a.eligible).to.eq(false);
    expect(a.reasons.join()).to.match(/liquidity/).and.match(/volume/).and.match(/younger/).and.match(/stale/);
  });
  it("rejects excessive volatility and pool divergence", () => {
    const a = assess(token(), [pool(), pool({ address: "P2", reserveUsd: 2e5, tokenPriceUsd: 0.02 })], candles(168, 0.2), NOW);
    expect(a.reasons.join()).to.match(/volatility/).and.match(/divergence/);
  });
  it("rejects missing token / price and large caps", () => {
    expect(assess(null, [], [], NOW).eligible).to.eq(false);
    expect(assess(token({ marketCapUsd: 5e9 }), [pool()], candles(), NOW).reasons.join()).to.match(/too large/);
  });
  it("flags unrevoked mint authority as a warning", () => {
    const a = assess(token(), [pool()], candles(), NOW, { mintAuthority: "X" });
    expect(a.warnings.join()).to.match(/mint authority/);
  });
  it("volatility math is deterministic", () => {
    expect(dailyVolatility(candles(3, 0))).to.eq(0);
    expect(dailyVolatility([])).to.eq(null);
  });
});
