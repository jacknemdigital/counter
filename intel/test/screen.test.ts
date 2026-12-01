import { expect } from "chai";
import { screenToken, assess } from "../src/eligibility";
import { aggregateFromPools } from "../src/oracle";

const row = (o: any = {}) => ({
  priceUsd: 0.01, marketCapUsd: 5e6, fdvUsd: 6e6, liquidityUsd: 3e5, volume24hUsd: 2e5, txns24h: { buys: 400, sells: 300 },
  poolCount: 3, pools: [{ liquidityUsd: 2e5 }, { liquidityUsd: 6e4 }, { liquidityUsd: 4e4 }],
  poolAgeDays: 40, liquidityConcentration: 0.66, priceDivergence: 0.01,
  authorities: { mintAuthority: null, freezeAuthority: null, tokenProgram: "spl-token" as const }, ...o,
});
const key = (s: any, k: string) => s.factors.find((f: any) => f.key === k);

describe("screenToken", () => {
  it("healthy token is eligible", () => expect(screenToken(row()).tier).to.eq("eligible"));
  it("freeze authority is a fail", () => {
    const s = screenToken(row({ authorities: { mintAuthority: null, freezeAuthority: "F", tokenProgram: "spl-token" } }));
    expect(s.tier).to.eq("ineligible"); expect(key(s, "freezeAuth").status).to.eq("fail");
  });
  it("missing price or liquidity is insufficient", () => {
    expect(screenToken(row({ priceUsd: null })).tier).to.eq("insufficient");
    expect(screenToken(row({ liquidityUsd: 0 })).tier).to.eq("insufficient");
  });
  it("two warns -> watch", () => {
    const s = screenToken(row({ marketCapUsd: null, authorities: { mintAuthority: "M", freezeAuthority: null, tokenProgram: "spl-token" } }));
    expect(key(s, "mcap").status).to.eq("warn"); expect(s.tier).to.eq("watch");
  });
  it("FDV is never used as circulating cap", () => expect(key(screenToken(row({ marketCapUsd: null })), "mcap").detail).to.match(/Circulating cap unavailable/));
  it("divergence thresholds", () => {
    expect(key(screenToken(row({ priceDivergence: 0.05 })), "divergence").status).to.eq("warn");
    expect(screenToken(row({ priceDivergence: 0.2 })).tier).to.eq("ineligible");
  });
  it("token-2022 transfer fee fails, plain token-2022 warns", () => {
    const a = (extensions?: string[]) => ({ mintAuthority: null, freezeAuthority: null, tokenProgram: "token-2022" as const, extensions });
    expect(key(screenToken(row({ authorities: a(["transferFeeConfig"]) })), "program").status).to.eq("fail");
    expect(key(screenToken(row({ authorities: a() })), "program").status).to.eq("warn");
  });
  it("full assess() carries factors incl. volatility", () => {
    const a = assess(null, [], [], 1_800_000_000);
    expect(a.factors!.some((f) => f.key === "volatility")).to.eq(true);
  });
});

const P = (address: string, reserveUsd: number, tokenPriceUsd: number) => ({ address, dex: "d", reserveUsd, tokenPriceUsd });
describe("aggregateFromPools", () => {
  it("two agreeing pools -> ok", () => {
    const r = aggregateFromPools([P("a", 1e5, 1), P("b", 5e4, 1.01)]);
    expect(r.ok).to.eq(true); expect(r.independentPools).to.eq(2); expect(r.priceUsd).to.eq(1);
  });
  it("outlier is excluded", () => {
    const r = aggregateFromPools([P("a", 1e5, 1), P("b", 8e4, 1.005), P("c", 3e4, 1.5)]);
    expect(r.ok).to.eq(true); expect(r.sources.find((s) => s.pool === "c")!.included).to.eq(false);
  });
  it("one small pool -> not ok", () => expect(aggregateFromPools([P("a", 5e4, 1)]).ok).to.eq(false));
  it("one deep pool -> ok single-source", () => {
    const r = aggregateFromPools([P("a", 3e5, 1), P("b", 5e3, 2)]);
    expect(r.ok).to.eq(true); expect(r.reason).to.eq("single-source");
  });
  it("disagreeing pools -> not ok", () => expect(aggregateFromPools([P("a", 1e5, 1), P("b", 1e5, 1.04)]).ok).to.eq(false));
});
