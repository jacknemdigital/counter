// npm run assess -- <mint> [--write]     assess one token, optionally write markets/<SYMBOL>.json
// npm run assess -- discover [n]          list long-tail candidates from top Solana pools
import * as fs from "fs";
import * as path from "path";
import { assessMint } from "./assess";
import { getTopSolanaPools, CG_SOURCE } from "./coingecko";

async function main() {
  const [cmd, arg] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  const write = process.argv.includes("--write");
  console.error(`[data source: ${CG_SOURCE}]`);
  if (cmd === "discover") {
    const n = Number(arg ?? 3);
    const seen = new Set<string>();
    for (let page = 1; page <= n; page++) {
      for (const p of await getTopSolanaPools(page)) {
        const a = p.attributes;
        const mint = p.relationships.base_token.data.id.replace("solana_", "");
        const mc = Number(a.market_cap_usd ?? a.fdv_usd ?? 0);
        const liq = Number(a.reserve_in_usd ?? 0);
        const age = (Date.now() - Date.parse(a.pool_created_at)) / 86400e3;
        if (seen.has(mint) || mc < 1e5 || mc > 2.5e8 || liq < 5e4 || age < 7) continue;
        seen.add(mint);
        console.log([mint, a.name, `mc=$${(mc / 1e6).toFixed(2)}M`, `liq=$${(liq / 1e3).toFixed(0)}k`, `age=${age.toFixed(0)}d`].join("  "));
      }
    }
    return;
  }
  if (!cmd) throw new Error("usage: assess <mint> [--write] | discover [pages]");
  const cfg = await assessMint(cmd, { skipDev: process.argv.includes("--skip-dev") });
  const a = cfg.assessment;
  console.log(`${cfg.name} (${cfg.symbol})  ${cfg.tokenMint}`);
  console.log(`  eligible: ${a.eligible ? "YES" : "NO"}`);
  a.reasons.forEach((r) => console.log(`  x ${r}`));
  a.warnings.forEach((w) => console.log(`  ! ${w}`));
  console.log("  metrics:", JSON.stringify(a.metrics));
  if (a.limits) console.log("  limits:", JSON.stringify(a.limits));
  cfg.developers.forEach((d) => console.log(`  dev [${d.confidence}] ${d.address} - ${d.role}`));
  cfg.devNotes.forEach((n) => console.log(`  note: ${n}`));
  if (write) {
    const dir = path.join(process.cwd(), "markets");
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `${cfg.symbol.replace(/[^A-Za-z0-9]/g, "") || cfg.tokenMint.slice(0, 8)}.json`);
    fs.writeFileSync(f, JSON.stringify(cfg, null, 2));
    console.log(`  wrote ${f}`);
  }
}
main().catch((e) => { console.error(e.message); process.exit(1); });
