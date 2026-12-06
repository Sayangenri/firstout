// Indexes mainnet once and writes the state to the given file (used by scripts/build-vercel.mjs).
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { mainnet, mainnetSnapshot, tickMainnet } from "../server/src/mainnet.ts";

const out = process.argv[2]!;
await tickMainnet();
await mainnet(); // warms the receipt and block-time caches
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, mainnetSnapshot());
console.log(`mainnet snapshot -> ${out}`);
