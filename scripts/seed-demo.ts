// Seed the live demo market on Base Sepolia (idempotent where possible):
//  - gas for the demo borrower and lender2 (from the deployer)
//  - faucet + supply dUSDC for deployer (lender 1), lender2 and the borrower (pool depth)
//  - arm an ExitAgent for lender 1 and lender 2 (threshold 90%, ALL, minChunk 1 dUSDC, 30 days, no cooldown)
// Usage: pnpm seed
import { createWalletClient, http, maxUint256, parseEther, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { abi, BASE_RPC, baseClient, deployments, explorer, requireKey } from "./lib/config.ts";

const { base } = deployments;
const wallet = (pk: Hex) =>
  createWalletClient({ account: privateKeyToAccount(pk), chain: baseSepolia, transport: http(BASE_RPC) });

const deployer = wallet(requireKey("DEPLOYER_PRIVATE_KEY"));
const lender2 = wallet(requireKey("LENDER2_PRIVATE_KEY"));
const borrower = wallet(requireKey("DEMO_BORROWER_PRIVATE_KEY"));

async function send(label: string, p: Promise<Hex>) {
  const hash = await p;
  const r = await baseClient.waitForTransactionReceipt({ hash });
  if (r.status !== "success") throw new Error(`${label} reverted: ${hash}`);
  console.log(`  ✓ ${label.padEnd(34)} ${explorer.baseTx(hash)}`);
  return r;
}

async function topUpGas(to: Address, min: bigint) {
  const bal = await baseClient.getBalance({ address: to });
  if (bal >= min) return;
  await send(`gas → ${to.slice(0, 8)}`, deployer.sendTransaction({ to, value: min - bal }));
}

const MIN_POSITION = 3_000_000_000n; // 3,000 daUSDC

async function faucetAndSupply(w: ReturnType<typeof wallet>, name: string) {
  const me = w.account.address;
  const aBal = await baseClient.readContract({ address: base.aToken, abi: abi.erc20, functionName: "balanceOf", args: [me] });
  if (aBal >= MIN_POSITION) return console.log(`  · ${name} already supplied (${aBal / 1_000_000n} daUSDC)`);
  try {
    await send(`${name} faucet`, w.writeContract({ address: base.usdc, abi: abi.erc20, functionName: "faucet" }));
  } catch {
    // Faucet cooldown (1h): top up from the demo borrower's dUSDC instead.
    await send(`${name} top-up 5000 dUSDC from borrower`, borrower.writeContract({ address: base.usdc, abi: abi.erc20, functionName: "transfer", args: [me, 5_000_000_000n] }));
  }
  const amt = await baseClient.readContract({ address: base.usdc, abi: abi.erc20, functionName: "balanceOf", args: [me] });
  await send(`${name} approve pool`, w.writeContract({ address: base.usdc, abi: abi.erc20, functionName: "approve", args: [base.pool, amt] }));
  await send(`${name} supply ${amt / 1_000_000n} dUSDC`, w.writeContract({ address: base.pool, abi: abi.pool, functionName: "supply", args: [base.usdc, amt, me, 0] }));
}

async function arm(w: ReturnType<typeof wallet>, name: string) {
  const me = w.account.address;
  let agent = await baseClient.readContract({ address: base.factory, abi: abi.factory, functionName: "agentOf", args: [me, base.pool, base.usdc] });
  if (agent === "0x0000000000000000000000000000000000000000") {
    const rules = {
      utilizationThresholdBps: 9_000,
      amountMode: 0,
      amountValue: 0n,
      minChunk: 1_000_000n,
      expiry: BigInt(Math.floor(Date.now() / 1000) + 30 * 86_400),
      cooldown: 0,
    };
    await send(`${name} createAgent`, w.writeContract({ address: base.factory, abi: abi.factory, functionName: "createAgent", args: [base.pool, base.usdc, base.aToken, rules] }));
    agent = await baseClient.readContract({ address: base.factory, abi: abi.factory, functionName: "agentOf", args: [me, base.pool, base.usdc] });
  } else {
    console.log(`  · ${name} agent exists ${agent}`);
  }
  const allowance = await baseClient.readContract({ address: base.aToken, abi: abi.erc20, functionName: "allowance", args: [me, agent] });
  if (allowance < maxUint256 / 2n) {
    await send(`${name} approve aUSDC → agent`, w.writeContract({ address: base.aToken, abi: abi.erc20, functionName: "approve", args: [agent, maxUint256] }));
  }
  return agent;
}

console.log("Seeding FirstOut demo market on Base Sepolia");
await topUpGas(borrower.account.address, parseEther("0.0008"));
await topUpGas(lender2.account.address, parseEther("0.0004"));
await faucetAndSupply(deployer, "lender1 (deployer)");
await faucetAndSupply(lender2, "lender2");
await faucetAndSupply(borrower, "pool depth (borrower)");
const a1 = await arm(deployer, "lender1");
const a2 = await arm(lender2, "lender2");
console.log(`\nAgents: lender1 ${a1}\n        lender2 ${a2}`);
