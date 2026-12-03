// FirstOut health check: can the Reactive contract react and pay, and can the Router receive callbacks?
// Usage: pnpm health   (exit code 1 if either side is in debt or unfunded)
import { formatEther, formatUnits } from "viem";
import { abi, baseClient, deployments, explorer, lasnaClient, reactiveMcp, SYSTEM_CONTRACT } from "./lib/config.ts";

const { base, lasna } = deployments;
const rc = lasna.firstOutReactive;
let problems = 0;

function line(label: string, value: string, warn = false) {
  if (warn) problems++;
  console.log(`${warn ? "⚠️ " : "  "} ${label.padEnd(28)} ${value}`);
}

// ---------------- Reactive side (Lasna)
const [rcBal, rcDebt, rcRes, rcRouter, rcPaused, agentCount, gasLimit, batchCap] = await Promise.all([
  lasnaClient.getBalance({ address: rc }),
  lasnaClient.readContract({ address: SYSTEM_CONTRACT, abi: abi.payable, functionName: "debt", args: [rc] }),
  lasnaClient.readContract({ address: SYSTEM_CONTRACT, abi: abi.payable, functionName: "reserves", args: [rc] }),
  lasnaClient.readContract({ address: rc, abi: abi.reactive, functionName: "router" }),
  lasnaClient.readContract({ address: rc, abi: abi.reactive, functionName: "paused" }),
  lasnaClient.readContract({ address: rc, abi: abi.reactive, functionName: "agentCount" }),
  lasnaClient.readContract({ address: rc, abi: abi.reactive, functionName: "callbackGasLimit" }),
  lasnaClient.readContract({ address: rc, abi: abi.reactive, functionName: "batchCap" }),
]);
const REACTION_COST = 30_000_000_000_000_000n; // ~0.03 lREACT, conservative (measured ~0.012–0.03)
console.log(`\nFirstOutReactive (Lasna) ${explorer.lasnaAddr(rc)}`);
line("debt", `${formatEther(rcDebt)} lREACT`, rcDebt > 0n);
line("reserves (system contract)", `${formatEther(rcRes)} lREACT`);
line("contract balance (pay())", `${formatEther(rcBal)} lREACT`, rcBal + rcRes < 10n * REACTION_COST);
line("≈ reactions left", `${(rcBal + rcRes) / REACTION_COST}`);
line("router", rcRouter, rcRouter.toLowerCase() !== base.router.toLowerCase());
line("paused", String(rcPaused), rcPaused);
line("registered agents", String(agentCount));
line("batch cap / callback gas", `${batchCap} / ${gasLimit}`);

// ---------------- Destination side (Base Sepolia)
const router = base.router;
const [rDebt, rRes, rBal, cash, debt, util] = await Promise.all([
  baseClient.readContract({ address: base.callbackProxy, abi: abi.payable, functionName: "debt", args: [router] }),
  baseClient.readContract({ address: base.callbackProxy, abi: abi.payable, functionName: "reserves", args: [router] }),
  baseClient.getBalance({ address: router }),
  baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: "availableLiquidity", args: [base.usdc] }),
  baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: "totalDebt", args: [base.usdc] }),
  baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: "utilizationBps", args: [base.usdc] }),
]);
const CALLBACK_COST = 20_000_000_000_000n; // ~2e-5 ETH, very conservative (measured ~1.5e-6)
console.log(`\nFirstOutRouter (Base Sepolia) ${explorer.baseAddr(router)}`);
line("debt (callback proxy)", `${formatEther(rDebt)} ETH`, rDebt > 0n);
line("reserves (callback proxy)", `${formatEther(rRes)} ETH`, rRes + rBal < 10n * CALLBACK_COST);
line("router balance (pay())", `${formatEther(rBal)} ETH`);

console.log(`\nDemoPool (Base Sepolia) ${explorer.baseAddr(base.pool)}`);
line("available cash", `${formatUnits(cash, 6)} dUSDC`);
line("total debt", `${formatUnits(debt, 6)} dUSDC`);
line("utilization", `${Number(util) / 100}%`);

// ---------------- Operator wallets
console.log(`\nWallets`);
for (const [name, addr] of [["deployer", base.deployer], ["demo borrower", base.demoBorrower]] as const) {
  const [b, l] = await Promise.all([baseClient.getBalance({ address: addr }), lasnaClient.getBalance({ address: addr })]);
  line(name, `${formatEther(b)} ETH (Base) · ${formatEther(l)} lREACT (Lasna)`);
}

// ---------------- Reactive MCP cross-check
const mcp = await reactiveMcp("get_rc_health", { rc, network: "lasna" });
console.log(`\nReactive MCP get_rc_health: ${mcp ? mcp.split("\n")[0] : "unreachable (skipped)"}`);

console.log(problems ? `\n${problems} warning(s).` : "\nAll healthy.");
process.exit(rcDebt > 0n || rDebt > 0n ? 1 : 0);
