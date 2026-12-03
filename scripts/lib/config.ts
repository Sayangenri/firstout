// Shared config for FirstOut scripts: chains, deployed addresses, ABIs, explorer links.
// Secrets are read from .env (server-side only) and never logged.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPublicClient, defineChain, http, type Address, type Hex } from "viem";
import { baseSepolia } from "viem/chains";

const ROOT = resolve(import.meta.dirname, "../..");
if (existsSync(resolve(ROOT, ".env"))) process.loadEnvFile(resolve(ROOT, ".env"));

export const lasna = defineChain({
  id: 5318007,
  name: "Reactive Lasna",
  nativeCurrency: { name: "lREACT", symbol: "lREACT", decimals: 18 },
  rpcUrls: { default: { http: [process.env.LASNA_RPC ?? "https://lasna-rpc.rnk.dev/"] } },
  blockExplorers: { default: { name: "Reactscan", url: "https://lasna.reactscan.net" } },
});

export const BASE_RPC = process.env.BASE_SEPOLIA_RPC ?? "https://sepolia.base.org";
export const baseClient = createPublicClient({ chain: baseSepolia, transport: http(BASE_RPC) });
export const lasnaClient = createPublicClient({ chain: lasna, transport: http(lasna.rpcUrls.default.http[0]) });

export { SYSTEM_CONTRACT } from "../../shared/abi.ts";

type BaseDeployment = {
  chainId: number;
  deployBlock: number;
  deployer: Address;
  callbackProxy: Address;
  usdc: Address;
  pool: Address;
  aToken: Address;
  factory: Address;
  exitAgentImplementation: Address;
  router: Address;
  demoBorrower: Address;
};
type LasnaDeployment = { chainId: number; deployBlock: number; deployer: Address; firstOutReactive: Address };

export const deployments = {
  base: JSON.parse(readFileSync(resolve(ROOT, "deployments/base-sepolia.json"), "utf8")) as BaseDeployment,
  lasna: JSON.parse(readFileSync(resolve(ROOT, "deployments/lasna.json"), "utf8")) as LasnaDeployment,
};

export { explorer } from "../../shared/abi.ts";

export function requireKey(name: string): Hex {
  const v = process.env[name];
  if (!v || !/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Error(`${name} missing or malformed in .env`);
  return v as Hex;
}

export { abi } from "../../shared/abi.ts";

/** Call a Reactive MCP tool (https://mcp.rnk.dev/mcp) and return its text output, or null if unreachable. */
export async function reactiveMcp(tool: string, args: Record<string, unknown>): Promise<string | null> {
  try {
    const res = await fetch("https://mcp.rnk.dev/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: tool, arguments: args } }),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await res.text();
    const line = text.split("\n").find((l) => l.startsWith("data: "));
    const json = JSON.parse(line ? line.slice(6) : text);
    return (json.result?.content ?? []).map((c: { text?: string }) => c.text ?? "").join("\n") || null;
  } catch {
    return null;
  }
}
