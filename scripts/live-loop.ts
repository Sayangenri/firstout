// Live evidence: N × (freeze → repay → FirstOut exit) on Base Sepolia ↔ Reactive Lasna.
// For each run it records the origin Repay tx (Base), the reactive tx (Lasna, `Dispatched`),
// the callback tx (Base, Router `Batch`), the exits, and latency. Appends to evidence/runs.jsonl
// and regenerates EVIDENCE.md.
// Usage: pnpm live-loop [runs=20] [minRepay=200] [maxRepay=600]
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  createWalletClient,
  decodeEventLog,
  http,
  maxUint256,
  type Hex,
  type Log,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { baseSepolia } from "viem/chains";
import { abi, BASE_RPC, baseClient, deployments, explorer, lasnaClient, requireKey } from "./lib/config.ts";
import { events } from "../shared/abi.ts";
import { histogram, summarize } from "./lib/stats.ts";

const RUNS = Number(process.argv[2] ?? 20);
const MIN_REPAY = Number(process.argv[3] ?? 200);
const MAX_REPAY = Number(process.argv[4] ?? 600);
const ROOT = resolve(import.meta.dirname, "..");
const RUNS_FILE = resolve(ROOT, "evidence/runs.jsonl");
const BASE_BLOCK_S = 0.2; // Base Sepolia block time (measured in spike: 1000 blocks = 200 s)

const { base, lasna } = deployments;
const borrower = createWalletClient({
  account: privateKeyToAccount(requireKey("DEMO_BORROWER_PRIVATE_KEY")),
  chain: baseSepolia,
  transport: http(BASE_RPC),
});
const me = borrower.account.address;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export type Run = {
  run: number;
  at: string;
  repayAmount: string;
  utilizationAfterRepayBps: number;
  origin: { tx: Hex; block: number; ts: number };
  reactive: { tx: Hex; block: number; ts: number; agents: number } | null;
  callback: { tx: Hex; block: number; ts: number; gasUsed: number } | null;
  exits: { agent: string; owner?: string; amount: string; success: boolean }[];
  latencyS: number | null;
  latencyBlocksS: number | null;
  wallMs: number | null;
};

async function tx(label: string, p: Promise<Hex>) {
  const hash = await p;
  const r = await baseClient.waitForTransactionReceipt({ hash, pollingInterval: 200 });
  if (r.status !== "success") throw new Error(`${label} reverted: ${hash}`);
  return r;
}

async function freeze() {
  const cash = await baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: "availableLiquidity", args: [base.usdc] });
  if (cash > 0n) {
    await tx("freeze", borrower.writeContract({ address: base.pool, abi: abi.pool, functionName: "borrow", args: [base.usdc, cash, 2n, 0, me] }));
  }
}

async function ensureApproval() {
  const allowance = await baseClient.readContract({ address: base.usdc, abi: abi.erc20, functionName: "allowance", args: [me, base.pool] });
  if (allowance < maxUint256 / 2n) {
    await tx("approve", borrower.writeContract({ address: base.usdc, abi: abi.erc20, functionName: "approve", args: [base.pool, maxUint256] }));
  }
}

async function findCallback(originTx: Hex, fromBlock: bigint, deadline: number) {
  while (Date.now() < deadline) {
    const logs = await baseClient.getLogs({
      address: base.router,
      event: events.batch,
      args: { originTx },
      fromBlock,
    });
    if (logs.length) return logs[0];
    await sleep(200);
  }
  return null;
}

async function findReactive(originTx: Hex, fromBlock: bigint, deadline: number) {
  const topic = BigInt(originTx);
  while (Date.now() < deadline) {
    const logs = await lasnaClient.getLogs({
      address: lasna.firstOutReactive,
      event: events.dispatched,
      args: { originTx: topic },
      fromBlock,
    });
    if (logs.length) return logs[0];
    await sleep(500);
  }
  return null;
}

function parseExits(logs: Log[]) {
  const exits: Run["exits"] = [];
  const owners = new Map<string, { owner: string; amount: bigint }>();
  for (const l of logs) {
    try {
      const ev = decodeEventLog({ abi: abi.agent, data: l.data, topics: l.topics });
      if (ev.eventName === "Exited") owners.set(l.address.toLowerCase(), { owner: ev.args.owner, amount: ev.args.amount });
    } catch {}
  }
  for (const l of logs) {
    if (l.address.toLowerCase() !== base.router.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: abi.router, data: l.data, topics: l.topics });
      if (ev.eventName === "ExitAttempt") {
        const o = owners.get(ev.args.agent.toLowerCase());
        exits.push({ agent: ev.args.agent, owner: o?.owner, amount: ev.args.exited.toString(), success: ev.args.success });
      }
    } catch {}
  }
  return exits;
}

async function runOnce(n: number): Promise<Run> {
  await freeze();
  const amount = BigInt(Math.round(MIN_REPAY + Math.random() * (MAX_REPAY - MIN_REPAY))) * 1_000_000n;
  const lasnaFrom = (await lasnaClient.getBlockNumber()) - 2n;

  const receipt = await tx("repay", borrower.writeContract({ address: base.pool, abi: abi.pool, functionName: "repay", args: [base.usdc, amount, 2n, me] }));
  const tReceipt = Date.now();
  const originBlock = await baseClient.getBlock({ blockNumber: receipt.blockNumber });
  const utilAfter = await baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: "utilizationBps", args: [base.usdc], blockNumber: receipt.blockNumber });

  const cbLog = await findCallback(receipt.transactionHash, receipt.blockNumber, Date.now() + 90_000);
  const tSeen = Date.now();
  const rcLog = await findReactive(receipt.transactionHash, lasnaFrom, Date.now() + 30_000);

  let callback: Run["callback"] = null;
  let exits: Run["exits"] = [];
  if (cbLog) {
    const [cbReceipt, cbBlock] = await Promise.all([
      baseClient.getTransactionReceipt({ hash: cbLog.transactionHash! }),
      baseClient.getBlock({ blockNumber: cbLog.blockNumber! }),
    ]);
    callback = { tx: cbLog.transactionHash!, block: Number(cbLog.blockNumber), ts: Number(cbBlock.timestamp), gasUsed: Number(cbReceipt.gasUsed) };
    exits = parseExits(cbReceipt.logs);
  }
  let reactive: Run["reactive"] = null;
  if (rcLog) {
    const b = await lasnaClient.getBlock({ blockNumber: rcLog.blockNumber! });
    const agents = Number((rcLog as unknown as { args: { agentCount: bigint } }).args.agentCount);
    reactive = { tx: rcLog.transactionHash!, block: Number(rcLog.blockNumber), ts: Number(b.timestamp), agents };
  }

  return {
    run: n,
    at: new Date().toISOString(),
    repayAmount: amount.toString(),
    utilizationAfterRepayBps: Number(utilAfter),
    origin: { tx: receipt.transactionHash, block: Number(receipt.blockNumber), ts: Number(originBlock.timestamp) },
    reactive,
    callback,
    exits,
    latencyS: callback ? callback.ts - Number(originBlock.timestamp) : null,
    latencyBlocksS: callback ? Number(((callback.block - Number(receipt.blockNumber)) * BASE_BLOCK_S).toFixed(1)) : null,
    wallMs: cbLog ? tSeen - tReceipt : null,
  };
}

// ------------------------------------------------------------------ EVIDENCE.md

const short = (h: string) => `${h.slice(0, 10)}…`;
const usd = (raw: string) => (Number(raw) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 });

export function renderEvidence(runs: Run[]) {
  const ok = runs.filter((r) => r.callback);
  const lat = ok.map((r) => r.latencyS!);
  const latB = ok.map((r) => r.latencyBlocksS!);
  const wall = ok.map((r) => r.wallMs!);
  const sT = summarize(lat);
  const sB = summarize(latB);
  const sW = summarize(wall);
  const exited = ok.flatMap((r) => r.exits).filter((e) => e.success).reduce((a, e) => a + Number(e.amount), 0) / 1e6;
  const byOwner = new Map<string, number>();
  for (const e of ok.flatMap((r) => r.exits).filter((e) => Number(e.amount) > 0)) {
    const k = e.owner ?? e.agent;
    byOwner.set(k, (byOwner.get(k) ?? 0) + 1);
  }
  const fairness = [...byOwner.entries()].map(([o, c]) => `\`${short(o)}\` **${c}**`).join(" · ");
  const hist = histogram(latB, 0.5)
    .map((b) => `| ${b.from.toFixed(1)}–${b.to.toFixed(1)} s | ${"█".repeat(b.count)} ${b.count} |`)
    .join("\n");

  const rows = runs
    .map((r) => {
      const ex = r.exits.filter((e) => Number(e.amount) > 0).map((e) => `${usd(e.amount)} → ${short(e.owner ?? e.agent)}`).join("<br>") || "—";
      return `| ${r.run} | ${usd(r.repayAmount)} | ${(r.utilizationAfterRepayBps / 100).toFixed(2)}% | [${short(r.origin.tx)}](${explorer.baseTx(r.origin.tx)}) | ${
        r.reactive ? `[${short(r.reactive.tx)}](${explorer.lasnaTx(r.reactive.tx)})` : "not found"
      } | ${r.callback ? `[${short(r.callback.tx)}](${explorer.baseTx(r.callback.tx)})` : "**none**"} | ${ex} | ${r.latencyS ?? "—"} | ${r.latencyBlocksS ?? "—"} | ${r.wallMs ?? "—"} |`;
    })
    .join("\n");

  return `# FirstOut: Live Evidence

Every run below is a real **freeze → repay → exit** loop on **Base Sepolia (84532)** with **Reactive Lasna (5318007)** in the middle. Nothing is simulated.

1. **Freeze:** the demo borrower borrows all available cash, taking the DemoPool to 100% utilization.
2. **Origin (Base):** the borrower repays $X. DemoPool emits Aave's \`Repay\` event.
3. **Reactive (Lasna):** \`FirstOutReactive.react()\` selects the armed agents and requests one callback (\`Dispatched\`).
4. **Callback (Base):** the callback proxy calls \`FirstOutRouter.execute\`. Each \`ExitAgent\` pulls the lender's approved aUSDC and calls \`pool.withdraw(…, owner)\`, so the **dUSDC lands in the lender's wallet**.

Generated by \`scripts/live-loop.ts\`. Raw data: [evidence/runs.jsonl](evidence/runs.jsonl).

## Summary

| Metric | Value |
|---|---|
| Runs | **${runs.length}** (${ok.length} with callback delivered) |
| Latency, block timestamps (origin → callback) | **p50 ${sT.p50} s · p95 ${sT.p95} s · max ${sT.max} s** |
| Latency, block count × 0.2 s | **p50 ${sB.p50.toFixed(1)} s · p95 ${sB.p95.toFixed(1)} s · max ${sB.max.toFixed(1)} s** |
| Observer wall-clock (receipt → callback log seen via RPC polling) | p50 ${(sW.p50 / 1000).toFixed(1)} s · p95 ${(sW.p95 / 1000).toFixed(1)} s |
| Total exited to lenders | **${exited.toLocaleString("en-US")} dUSDC** |

How it's measured:
- **Latency** is \`callback block timestamp − origin block timestamp\`, both on Base Sepolia. Base timestamps are whole seconds even though blocks come every 200 ms, so we also report the **block distance × 0.2 s** for sub-second resolution.
- **Wall-clock** includes the observer's RPC round-trips, so it's an upper bound.

### Latency histogram (block count × 0.2 s)

| Bucket | Runs |
|---|---|
${hist}

### Fairness between lenders

Exits by lender in these runs: ${fairness}. Agents take turns leading the batch (round-robin), so no single lender always reaches the refill first.

> **v1 note.** The first deployment ([evidence/v1/EVIDENCE.md](evidence/v1/EVIDENCE.md): 24 runs, p50 1 s) exposed a fairness bug. When every agent fit in one batch, the round-robin cursor never advanced, and lender 1 took **24/24** refills. It was fixed in \`FirstOutReactive._select\` with a regression test, then the core was redeployed as v2 (below). v1 was paused and its agents disarmed.

## Contracts

| Contract | Chain | Address |
|---|---|---|
| DemoUSDC | Base Sepolia | [\`${base.usdc}\`](${explorer.baseAddr(base.usdc)}) |
| DemoPool | Base Sepolia | [\`${base.pool}\`](${explorer.baseAddr(base.pool)}) |
| DemoAToken (daUSDC) | Base Sepolia | [\`${base.aToken}\`](${explorer.baseAddr(base.aToken)}) |
| ExitAgentFactory | Base Sepolia | [\`${base.factory}\`](${explorer.baseAddr(base.factory)}) |
| ExitAgent (implementation) | Base Sepolia | [\`${base.exitAgentImplementation}\`](${explorer.baseAddr(base.exitAgentImplementation)}) |
| FirstOutRouter | Base Sepolia | [\`${base.router}\`](${explorer.baseAddr(base.router)}) |
| FirstOutReactive | Reactive Lasna | [\`${lasna.firstOutReactive}\`](${explorer.lasnaAddr(lasna.firstOutReactive)}) |
| Callback proxy (Reactive) | Base Sepolia | [\`${base.callbackProxy}\`](${explorer.baseAddr(base.callbackProxy)}) |

## All runs

| # | Repay (dUSDC) | Util. after repay | Origin tx (Base) | Reactive tx (Lasna) | Callback tx (Base) | Exited → lender | Δts (s) | Δblocks×0.2 (s) | Wall (ms) |
|---|---|---|---|---|---|---|---|---|---|
${rows}
`;
}

// ------------------------------------------------------------------ main

if (import.meta.main) {
  mkdirSync(resolve(ROOT, "evidence"), { recursive: true });
  await ensureApproval();
  const prior = existsSync(RUNS_FILE) ? readFileSync(RUNS_FILE, "utf8").trim().split("\n").filter(Boolean).length : 0;
  console.log(`Running ${RUNS} live loops (repay ${MIN_REPAY}–${MAX_REPAY} dUSDC). Prior runs: ${prior}`);
  for (let i = 1; i <= RUNS; i++) {
    try {
      const r = await runOnce(prior + i);
      appendFileSync(RUNS_FILE, JSON.stringify(r) + "\n");
      const got = r.exits.filter((e) => Number(e.amount) > 0).map((e) => usd(e.amount)).join("+") || "0";
      console.log(
        `#${r.run} repay ${usd(r.repayAmount)} util ${(r.utilizationAfterRepayBps / 100).toFixed(1)}% → ` +
          (r.callback ? `callback +${r.latencyS}s (${r.latencyBlocksS}s by blocks), exited ${got}` : "NO CALLBACK"),
      );
    } catch (e) {
      console.log(`#${prior + i} error: ${(e as Error).message.split("\n")[0]}`);
    }
    await sleep(1500);
  }
  const all = readFileSync(RUNS_FILE, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Run);
  // The mainnet section below "## Mainnet" is written by hand: keep it when regenerating the testnet part.
  const evPath = resolve(ROOT, "EVIDENCE.md");
  const prev = existsSync(evPath) ? readFileSync(evPath, "utf8") : "";
  const at = prev.indexOf("\n## Mainnet");
  const tail = at >= 0 ? prev.slice(at) : "";
  writeFileSync(evPath, renderEvidence(all).trimEnd() + "\n" + tail);
  console.log(`\nEVIDENCE.md written (${all.length} runs).`);
}

