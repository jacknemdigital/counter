// Developer identification from verifiable on-chain evidence + a manual disclosure registry.
// Deliberately simple: no wallet clustering. Anonymous wallets can always circumvent this.
import { Connection, PublicKey } from "@solana/web3.js";
import * as fs from "fs";
import * as path from "path";

export type Confidence = "confirmed" | "likely";
export interface DevWallet { address: string; role: string; confidence: Confidence; evidence: string }

const RPC = process.env.SOLANA_MAINNET_RPC || "https://api.mainnet-beta.solana.com";
const METADATA_PROGRAM = new PublicKey("metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s");
// Shared launchpad/program authorities: not individual developers.
const SHARED_AUTHORITIES = new Set([
  "TSLvdd1pWpHVjahSpsvCXUbgwsL3JAcvokwaKt1eokM", // pump.fun
  "11111111111111111111111111111111",
]);
const REGISTRY = path.join(__dirname, "..", "data", "developers.json");

export function registryWallets(mint: string): DevWallet[] {
  try {
    const reg = JSON.parse(fs.readFileSync(REGISTRY, "utf8"));
    return (reg[mint] ?? []).map((w: any) => ({ ...w, confidence: "confirmed" as const }));
  } catch { return []; }
}

export async function identifyDevelopers(mint: string, maxPages = 3): Promise<{ wallets: DevWallet[]; mintAuthority: string | null; freezeAuthority: string | null; notes: string[] }> {
  const conn = new Connection(RPC, "confirmed");
  const notes: string[] = [];
  const out = new Map<string, DevWallet>();
  const add = (w: DevWallet) => { if (!out.has(w.address) || w.confidence === "confirmed") out.set(w.address, w); };
  registryWallets(mint).forEach(add);

  let mintAuthority: string | null = null, freezeAuthority: string | null = null;
  const acc = await conn.getParsedAccountInfo(new PublicKey(mint));
  const parsed: any = (acc.value?.data as any)?.parsed?.info;
  if (parsed) {
    mintAuthority = parsed.mintAuthority ?? null;
    freezeAuthority = parsed.freezeAuthority ?? null;
    if (mintAuthority && !SHARED_AUTHORITIES.has(mintAuthority)) add({ address: mintAuthority, role: "mint authority", confidence: "confirmed", evidence: "current SPL mint authority (on-chain)" });
    if (freezeAuthority && freezeAuthority !== mintAuthority) add({ address: freezeAuthority, role: "freeze authority", confidence: "confirmed", evidence: "current SPL freeze authority (on-chain)" });
  } else notes.push("mint account not readable on mainnet RPC");

  // Metaplex metadata update authority (bytes 1..33 of the metadata account).
  const [mdPda] = PublicKey.findProgramAddressSync([Buffer.from("metadata"), METADATA_PROGRAM.toBuffer(), new PublicKey(mint).toBuffer()], METADATA_PROGRAM);
  const md = await conn.getAccountInfo(mdPda);
  if (md && md.data.length > 33) {
    const ua = new PublicKey(md.data.subarray(1, 33)).toBase58();
    if (!SHARED_AUTHORITIES.has(ua)) add({ address: ua, role: "metadata update authority", confidence: "confirmed", evidence: `Metaplex metadata ${mdPda.toBase58()}` });
    else notes.push(`metadata update authority is a shared launchpad authority (${ua}); ignored`);
  }

  // Walk signature history back to the oldest transaction touching the mint (bounded).
  let before: string | undefined, oldest: string | undefined, complete = false;
  for (let i = 0; i < maxPages; i++) {
    const sigs = await conn.getSignaturesForAddress(new PublicKey(mint), { before, limit: 1000 });
    if (!sigs.length) { complete = true; break; }
    oldest = sigs[sigs.length - 1].signature; before = oldest;
    if (sigs.length < 1000) { complete = true; break; }
  }
  if (oldest && complete) {
    const tx = await conn.getTransaction(oldest, { maxSupportedTransactionVersion: 0 });
    const keys = tx?.transaction.message.getAccountKeys?.().staticAccountKeys ?? [];
    const payer = keys[0]?.toBase58();
    if (payer) add({ address: payer, role: "token deployer (fee payer of creation tx)", confidence: "likely", evidence: `creation tx ${oldest}` });
  } else notes.push(`creation tx not reached within ${maxPages * 1000} signatures; deployer unidentified`);

  return { wallets: [...out.values()], mintAuthority, freezeAuthority, notes };
}
