// Shared config for FirstOut scripts: chains, deployed addresses, ABIs, explorer links.
// Secrets are read from .env (server-side only) and never logged.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPublicClient, defineChain, http, parseAbi, type Address, type Hex } from "viem";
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

export const SYSTEM_CONTRACT = "0x8888888888888888888888888888888888888888" as const;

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

export const explorer = {
  baseTx: (h: Hex | string) => `https://sepolia.basescan.org/tx/${h}`,
  baseAddr: (a: string) => `https://sepolia.basescan.org/address/${a}`,
  lasnaTx: (h: Hex | string) => `https://lasna.reactscan.net/tx/${h}`,
  lasnaAddr: (a: string) => `https://lasna.reactscan.net/address/${a}`,
};

export function requireKey(name: string): Hex {
  const v = process.env[name];
  if (!v || !/^0x[0-9a-fA-F]{64}$/.test(v)) throw new Error(`${name} missing or malformed in .env`);
  return v as Hex;
}

export const abi = {
  payable: parseAbi([
    "function debt(address) view returns (uint256)",
    "function reserves(address) view returns (uint256)",
  ]),
  erc20: parseAbi([
    "function balanceOf(address) view returns (uint256)",
    "function approve(address,uint256) returns (bool)",
    "function transfer(address,uint256) returns (bool)",
    "function allowance(address,address) view returns (uint256)",
    "function totalSupply() view returns (uint256)",
    "function faucet()",
    "function lastFaucet(address) view returns (uint256)",
  ]),
  pool: parseAbi([
    "function supply(address asset,uint256 amount,address onBehalfOf,uint16 referralCode)",
    "function withdraw(address asset,uint256 amount,address to) returns (uint256)",
    "function borrow(address asset,uint256 amount,uint256 interestRateMode,uint16 referralCode,address onBehalfOf)",
    "function repay(address asset,uint256 amount,uint256 interestRateMode,address onBehalfOf) returns (uint256)",
    "function availableLiquidity(address) view returns (uint256)",
    "function totalDebt(address) view returns (uint256)",
    "function utilizationBps(address) view returns (uint256)",
    "function debtOf(address) view returns (uint256)",
    "event Repay(address indexed reserve, address indexed user, address indexed repayer, uint256 amount, bool useATokens)",
    "event Supply(address indexed reserve, address user, address indexed onBehalfOf, uint256 amount, uint16 indexed referralCode)",
  ]),
  factory: parseAbi([
    "struct Rules { uint16 utilizationThresholdBps; uint8 amountMode; uint256 amountValue; uint256 minChunk; uint64 expiry; uint32 cooldown; }",
    "function createAgent(address pool,address asset,address aToken,Rules rules) returns (address)",
    "function agentOf(address,address,address) view returns (address)",
    "function predictAgent(address,address,address) view returns (address)",
    "event AgentArmed(address indexed agent, address indexed owner, address indexed pool, address asset, uint256 minChunk, uint64 expiry)",
  ]),
  agent: parseAbi([
    "struct Rules { uint16 utilizationThresholdBps; uint8 amountMode; uint256 amountValue; uint256 minChunk; uint64 expiry; uint32 cooldown; }",
    "function rules() view returns (Rules)",
    "function setRules(Rules rules)",
    "function armed() view returns (bool)",
    "function exitedTotal() view returns (uint128)",
    "function exitableAmount() view returns (uint256)",
    "event Exited(address indexed owner, uint256 amount, uint256 originBlock, bytes32 indexed originTx, uint256 blockNumber, uint256 timestamp)",
    "event Skipped(uint8 indexed reason, bytes32 indexed originTx)",
  ]),
  router: parseAbi([
    "event Batch(bytes32 indexed originTx, uint256 originBlock, uint256 agents)",
    "event ExitAttempt(address indexed agent, bool success, bytes reason, bytes32 indexed originTx, uint256 exited)",
  ]),
  reactive: parseAbi([
    "function agentCount() view returns (uint256)",
    "function router() view returns (address)",
    "function paused() view returns (bool)",
    "function batchCap() view returns (uint256)",
    "function callbackGasLimit() view returns (uint64)",
    "event Dispatched(uint256 indexed originTx, uint256 agentCount, uint256 amount, bool requested)",
    "event NoEligibleAgents(uint256 indexed originTx, uint256 amount)",
  ]),
};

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
