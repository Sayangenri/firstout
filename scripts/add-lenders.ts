// Add more independent lenders to the demo market, each from its own wallet, each with its own ExitAgent
// and different rules (so analytics shows variety). Idempotent: skips steps already done.
// Usage: pnpm add-lenders
import { createWalletClient, http, maxUint256, parseEther, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { abi, BASE_RPC, baseClient, deployments, explorer, requireKey } from "./lib/config.ts";

const { base } = deployments;
const wallet = (pk: Hex) => createWalletClient({ account: privateKeyToAccount(pk), chain: baseSepolia, transport: http(BASE_RPC) });
const deployer = wallet(requireKey("DEPLOYER_PRIVATE_KEY"));
const DAY = 86_400n;
const now = () => BigInt(Math.floor(Date.now() / 1000));

type Plan = { name: string; key: string; supply: bigint; rules: { utilizationThresholdBps: number; amountMode: number; amountValue: bigint; minChunk: bigint; days: bigint; cooldown: number }; label: string };
const lenders: Plan[] = [
  { name: "lender3", key: "LENDER3_PRIVATE_KEY", supply: 4_000_000_000n, label: "95% threshold · exit ALL · min 1", rules: { utilizationThresholdBps: 9_500, amountMode: 0, amountValue: 0n, minChunk: 1_000_000n, days: 30n, cooldown: 0 } },
  { name: "lender4", key: "LENDER4_PRIVATE_KEY", supply: 6_000_000_000n, label: "90% · exit 50% of position · min 1", rules: { utilizationThresholdBps: 9_000, amountMode: 1, amountValue: 5_000n, minChunk: 1_000_000n, days: 14n, cooldown: 0 } },
  { name: "lender5", key: "LENDER5_PRIVATE_KEY", supply: 3_000_000_000n, label: "85% · fixed max 500 · min chunk 50", rules: { utilizationThresholdBps: 8_500, amountMode: 2, amountValue: 500_000_000n, minChunk: 50_000_000n, days: 7n, cooldown: 0 } },
];

async function send(label: string, p: Promise<Hex>) {
  const hash = await p;
  const r = await baseClient.waitForTransactionReceipt({ hash, pollingInterval: 250 });
  if (r.status !== "success") throw new Error(`${label} reverted: ${hash}`);
  console.log(`  ✓ ${label.padEnd(40)} ${explorer.baseTx(hash)}`);
}

for (const l of lenders) {
  const w = wallet(requireKey(l.key));
  const me = w.account.address;
  console.log(`\n${l.name} ${me} (${l.label})`);

  const eth = await baseClient.getBalance({ address: me });
  const need = parseEther("0.0004");
  if (eth < need) await send("gas from deployer", deployer.sendTransaction({ to: me, value: need - eth }));

  const aBal = await baseClient.readContract({ address: base.aToken, abi: abi.erc20, functionName: "balanceOf", args: [me] });
  if (aBal < l.supply) {
    const usdc = await baseClient.readContract({ address: base.usdc, abi: abi.erc20, functionName: "balanceOf", args: [me] });
    if (usdc < l.supply) await send("faucet 10,000 dUSDC", w.writeContract({ address: base.usdc, abi: abi.erc20, functionName: "faucet" }));
    await send("approve pool", w.writeContract({ address: base.usdc, abi: abi.erc20, functionName: "approve", args: [base.pool, l.supply] }));
    await send(`supply ${l.supply / 1_000_000n} dUSDC`, w.writeContract({ address: base.pool, abi: abi.pool, functionName: "supply", args: [base.usdc, l.supply, me, 0] }));
  } else console.log("  · already supplied");

  let agent = await baseClient.readContract({ address: base.factory, abi: abi.factory, functionName: "agentOf", args: [me, base.pool, base.usdc] });
  if (agent === "0x0000000000000000000000000000000000000000") {
    const { days, ...rest } = l.rules;
    await send("createAgent", w.writeContract({ address: base.factory, abi: abi.factory, functionName: "createAgent", args: [base.pool, base.usdc, base.aToken, { ...rest, expiry: now() + days * DAY }] }));
    agent = await baseClient.readContract({ address: base.factory, abi: abi.factory, functionName: "agentOf", args: [me, base.pool, base.usdc] });
  } else console.log(`  · agent exists ${agent}`);
  const allowance = await baseClient.readContract({ address: base.aToken, abi: abi.erc20, functionName: "allowance", args: [me, agent] });
  if (allowance < maxUint256 / 2n) await send("approve daUSDC → agent", w.writeContract({ address: base.aToken, abi: abi.erc20, functionName: "approve", args: [agent, maxUint256] }));
  console.log(`  agent ${agent}`);
}
