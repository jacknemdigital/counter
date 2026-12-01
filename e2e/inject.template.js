async (page) => {
  const KEYS = __KEYS__;
  const imported = {};
  async function keyFor(who) {
    if (!imported[who]) {
      const pk = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(KEYS[who].seed, "hex")]);
      imported[who] = await globalThis.crypto.subtle.importKey("pkcs8", pk, { name: "Ed25519" }, false, ["sign"]);
    }
    return imported[who];
  }
  try { await page.exposeFunction("__counterSign", async (who, msg) => Array.from(new Uint8Array(await globalThis.crypto.subtle.sign("Ed25519", await keyFor(who), Uint8Array.from(msg))))); } catch (e) {}
  const pubs = Object.fromEntries(Object.entries(KEYS).map(([k, v]) => [k, { pub: v.pub, addr: v.addr }]));
  await page.addInitScript((pubs) => {
    const who = localStorage.getItem("__testWallet") || "a";
    const me = pubs[who];
    const account = { address: me.addr, publicKey: new Uint8Array(me.pub), chains: ["solana:devnet", "solana:mainnet", "solana:testnet"], features: ["solana:signTransaction"], label: "test " + who };
    async function signTx(tx) {
      const b = new Uint8Array(tx); const nSig = b[0]; const msg = b.slice(1 + 64 * nSig);
      const hdr = (msg[0] & 0x80) !== 0 ? 1 : 0; const nReq = msg[hdr]; const keysAt = hdr + 4;
      let idx = -1;
      for (let i = 0; i < nReq; i++) { const k = msg.slice(keysAt + 32 * i, keysAt + 32 * (i + 1)); if (k.every((x, j) => x === me.pub[j])) { idx = i; break; } }
      if (idx < 0) throw new Error("test wallet is not a required signer");
      b.set(await window.__counterSign(who, Array.from(msg)), 1 + 64 * idx); return b;
    }
    const wallet = {
      version: "1.0.0", name: "Counter Test Wallet", icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMiIgaGVpZ2h0PSIzMiI+PHJlY3Qgd2lkdGg9IjMyIiBoZWlnaHQ9IjMyIiBmaWxsPSIjMjBDOTk3Ii8+PC9zdmc+",
      chains: account.chains, accounts: [account],
      features: {
        "standard:connect": { version: "1.0.0", connect: async () => ({ accounts: [account] }) },
        "standard:disconnect": { version: "1.0.0", disconnect: async () => {} },
        "standard:events": { version: "1.0.0", on: () => () => {} },
        "solana:signTransaction": { version: "1.0.0", supportedTransactionVersions: ["legacy", 0], signTransaction: async (...inputs) => Promise.all(inputs.map(async ({ transaction }) => ({ signedTransaction: await signTx(transaction) }))) },
      },
    };
    const cb = ({ register }) => register(wallet);
    try { window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: cb })); } catch (e) {}
    window.addEventListener("wallet-standard:app-ready", ({ detail }) => cb(detail));
  }, pubs);
  return "injected";
}
