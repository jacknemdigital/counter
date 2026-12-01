// Generates .playwright-mcp/inject.js from keys/devnet/*.json (devnet throwaway keys; output is gitignored).
const fs = require("fs"); const bs58 = require("bs58").default || require("bs58");
const keys = {};
for (const [k, f] of [["a", "trader-a"], ["b", "trader-b"], ["c", "trader-c"], ["dev", "demo-developer"], ["fresh", "fresh-user2"]]) {
  const sk = Uint8Array.from(JSON.parse(fs.readFileSync(`keys/devnet/${f}.json`)));
  keys[k] = { seed: Buffer.from(sk.slice(0, 32)).toString("hex"), pub: Array.from(sk.slice(32)), addr: bs58.encode(sk.slice(32)) };
}
const tpl = fs.readFileSync(__dirname + "/inject.template.js", "utf8");
fs.mkdirSync(".playwright-mcp", { recursive: true });
// unique signer name per generation: Playwright cannot re-register an exposed function on the same page
const fn = "__counterSign_" + Date.now();
fs.writeFileSync(".playwright-mcp/inject.js", tpl.replace("__KEYS__", JSON.stringify(keys)).split("__counterSign").join(fn));
console.log("wrote .playwright-mcp/inject.js for", Object.values(keys).map((k) => k.addr).join(", "));
