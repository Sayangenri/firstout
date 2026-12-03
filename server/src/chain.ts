// Chain clients for the demo server. The DEMO_BORROWER key is read here, server-side only, and never
// returned by any endpoint or logged.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPublicClient, createWalletClient, defineChain, http, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";

export const ROOT = resolve(import.meta.dirname, "../..");
if (existsSync(resolve(ROOT, ".env"))) process.loadEnvFile(resolve(ROOT, ".env"));

export const lasna = defineChain({
  id: 5318007,
  name: "Reactive Lasna",
  nativeCurrency: { name: "lREACT", symbol: "lREACT", decimals: 18 },
  rpcUrls: { default: { http: [process.env.LASNA_RPC ?? "https://lasna-rpc.rnk.dev/"] } },
});

const BASE_RPC = process.env.BASE_SEPOLIA_RPC ?? "https://sepolia.base.org";
export const baseClient = createPublicClient({ chain: baseSepolia, transport: http(BASE_RPC) });
export const lasnaClient = createPublicClient({ chain: lasna, transport: http(lasna.rpcUrls.default.http[0]) });
/** sepolia.base.org caps eth_getLogs at 200 blocks; range scans use a node that allows wider ranges. */
export const baseLogsClient = createPublicClient({
  chain: baseSepolia,
  transport: http(process.env.BASE_LOGS_RPC ?? "https://base-sepolia-rpc.publicnode.com"),
});

export type BaseDeployment = {
  deployBlock: number;
  callbackProxy: Address;
  usdc: Address;
  pool: Address;
  aToken: Address;
  factory: Address;
  router: Address;
  demoBorrower: Address;
};
export const base = JSON.parse(readFileSync(resolve(ROOT, "deployments/base-sepolia.json"), "utf8")) as BaseDeployment;
export const lasnaDeployment = JSON.parse(readFileSync(resolve(ROOT, "deployments/lasna.json"), "utf8")) as {
  firstOutReactive: Address;
};

function loadBorrowerKey(): Hex {
  const k = process.env.DEMO_BORROWER_PRIVATE_KEY;
  if (!k || !/^0x[0-9a-fA-F]{64}$/.test(k)) throw new Error("DEMO_BORROWER_PRIVATE_KEY missing in .env (server-side only)");
  return k as Hex;
}

const account = privateKeyToAccount(loadBorrowerKey());
if (account.address.toLowerCase() !== base.demoBorrower.toLowerCase()) {
  throw new Error("DEMO_BORROWER_PRIVATE_KEY does not match deployments/base-sepolia.json demoBorrower");
}
export const borrower = createWalletClient({ account, chain: baseSepolia, transport: http(BASE_RPC) });
