import * as fs from "fs";
import { assessMint } from "../intel/src/assess";
const C: [string, string][] = [["BONK","DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263"],["WIF","EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm"],["POPCAT","7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr"],["GIGA","63LfDmNb3MQ8mw9MtZ2To9bEA2M71kZUUGq5tiJxcqj9"],["MOODENG","ED5nyyWEzpPPiWimP8vYm7sD7TD3LAt3Q3gRTWHzPJBY"],["FARTCOIN","9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump"],["GOAT","CzLSujWBLFsSjncfkh59rUFqvafWcY5tzedWJSuypump"],["USELESS","Dz9mQ9NzkBcCsuGPFJ3r1bS4wgqKMHBPiVuniW8Mbonk"]];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
(async () => {
  for (const [sym, mint] of C) {
    for (let a = 0; a < 3; a++) {
      try {
        const c = await assessMint(mint, { maxSigPages: 1 });
        if (!c.assessment.eligible) { console.log(`${sym}: no longer eligible: ${c.assessment.reasons.join("; ")}`); break; }
        fs.writeFileSync(`markets/${sym}.json`, JSON.stringify(c, null, 2));
        console.log(`${sym}: written; restricted=${c.restricted.length} (${c.developers.map((d) => d.role).join(", ") || "none identified"}); lev=${c.assessment.limits?.leverageBps}`);
        break;
      } catch (e: any) { if (a === 2) console.log(`${sym}: error ${e.message.slice(0, 80)}`); await sleep(30_000); }
    }
    await sleep(6_000);
  }
})();
