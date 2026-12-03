// Read-only indexer: follows one origin event across Base Sepolia → Lasna → Base Sepolia and computes latency.
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { decodeEventLog, type Hex, type Log } from "viem";
import { abi, SKIP_REASONS } from "../../shared/abi.ts";
import { summarize, histogram } from "../../scripts/lib/stats.ts";
import { ROOT, base, baseClient, lasnaClient, lasnaDeployment } from "./chain.ts";

const BASE_BLOCK_S = 0.2;

export type Trace = {
  originTx: Hex;
  origin: { block: number; ts: number; kind: "Repay" | "Supply" | "other"; amount: string | null } | null;
  reactive: { tx: Hex; block: number; ts: number; agents: number; dispatched: boolean } | null;
  callback: { tx: Hex; block: number; ts: number; gasUsed: number } | null;
  exits: { agent: string; owner?: string; amount: string; success: boolean; skipped?: string }[];
  latencyS: number | null;
  latencyBlocksS: number | null;
  complete: boolean;
};

const done = new Map<string, Trace>();

export async function trace(originTx: Hex): Promise<Trace> {
  const cached = done.get(originTx);
  if (cached) return cached;
  const t: Trace = { originTx, origin: null, reactive: null, callback: null, exits: [], latencyS: null, latencyBlocksS: null, complete: false };

  const receipt = await baseClient.getTransactionReceipt({ hash: originTx }).catch(() => null);
  if (!receipt) return t;
  const ob = await baseClient.getBlock({ blockNumber: receipt.blockNumber });
  t.origin = { block: Number(receipt.blockNumber), ts: Number(ob.timestamp), kind: "other", amount: null };
  for (const l of receipt.logs) {
    if (l.address.toLowerCase() !== base.pool.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: abi.pool, data: l.data, topics: l.topics });
      if (ev.eventName === "Repay" || ev.eventName === "Supply") {
        t.origin.kind = ev.eventName;
        t.origin.amount = ev.args.amount.toString();
      }
    } catch {}
  }

  const latest = await baseClient.getBlockNumber();
  // sepolia.base.org caps eth_getLogs at 200 blocks; callbacks land within ~10 blocks (2 s).
  const to = receipt.blockNumber + 199n < latest ? receipt.blockNumber + 199n : latest;
  const [cbLogs, rcLogs] = await Promise.all([
    baseClient.getLogs({ address: base.router, event: abi.router[0], args: { originTx }, fromBlock: receipt.blockNumber, toBlock: to }),
    findReactive(originTx),
  ]);

  if (rcLogs) t.reactive = rcLogs;
  const cb = cbLogs[0];
  if (cb) {
    const [cbReceipt, cbBlock] = await Promise.all([
      baseClient.getTransactionReceipt({ hash: cb.transactionHash! }),
      baseClient.getBlock({ blockNumber: cb.blockNumber! }),
    ]);
    t.callback = { tx: cb.transactionHash!, block: Number(cb.blockNumber), ts: Number(cbBlock.timestamp), gasUsed: Number(cbReceipt.gasUsed) };
    t.exits = parseExits(cbReceipt.logs);
    t.latencyS = t.callback.ts - t.origin.ts;
    t.latencyBlocksS = Number(((t.callback.block - t.origin.block) * BASE_BLOCK_S).toFixed(1));
  }
  // Complete when the callback is in and the reactive tx is known, or when Lasna decided not to dispatch.
  t.complete = (!!t.callback && !!t.reactive) || (!!t.reactive && !t.reactive.dispatched);
  if (t.complete) done.set(originTx, t);
  return t;
}

async function findReactive(originTx: Hex): Promise<Trace["reactive"]> {
  const latest = await lasnaClient.getBlockNumber();
  const fromBlock = latest > 3600n ? latest - 3600n : 0n;
  const topic = BigInt(originTx);
  const [disp, none] = await Promise.all([
    lasnaClient.getLogs({ address: lasnaDeployment.firstOutReactive, event: abi.reactive[5], args: { originTx: topic }, fromBlock }),
    lasnaClient.getLogs({ address: lasnaDeployment.firstOutReactive, event: abi.reactive[6], args: { originTx: topic }, fromBlock }),
  ]);
  const l = disp[0] ?? none[0];
  if (!l) return null;
  const b = await lasnaClient.getBlock({ blockNumber: l.blockNumber! });
  const args = (l as unknown as { args: { agentCount?: bigint; requested?: boolean } }).args;
  return {
    tx: l.transactionHash!,
    block: Number(l.blockNumber),
    ts: Number(b.timestamp),
    agents: Number(args.agentCount ?? 0n),
    dispatched: disp.length > 0 && args.requested !== false,
  };
}

function parseExits(logs: Log[]) {
  const exited = new Map<string, { owner: string; amount: bigint }>();
  const skipped = new Map<string, string>();
  for (const l of logs) {
    try {
      const ev = decodeEventLog({ abi: abi.agent, data: l.data, topics: l.topics });
      if (ev.eventName === "Exited") exited.set(l.address.toLowerCase(), { owner: ev.args.owner, amount: ev.args.amount });
      if (ev.eventName === "Skipped") skipped.set(l.address.toLowerCase(), SKIP_REASONS[ev.args.reason] ?? `reason ${ev.args.reason}`);
    } catch {}
  }
  const out: Trace["exits"] = [];
  for (const l of logs) {
    if (l.address.toLowerCase() !== base.router.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: abi.router, data: l.data, topics: l.topics });
      if (ev.eventName !== "ExitAttempt") continue;
      const k = ev.args.agent.toLowerCase();
      out.push({ agent: ev.args.agent, owner: exited.get(k)?.owner, amount: ev.args.exited.toString(), success: ev.args.success, skipped: skipped.get(k) });
    } catch {}
  }
  return out;
}

// ------------------------------------------------------------------ pool + evidence

let poolCache: { at: number; data: unknown } | null = null;
export async function poolStatus() {
  if (poolCache && Date.now() - poolCache.at < 1500) return poolCache.data;
  const [cash, debt, util, supply, agents] = await Promise.all([
    baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: "availableLiquidity", args: [base.usdc] }),
    baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: "totalDebt", args: [base.usdc] }),
    baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: "utilizationBps", args: [base.usdc] }),
    baseClient.readContract({ address: base.aToken, abi: abi.erc20, functionName: "totalSupply" }),
    lasnaClient.readContract({ address: lasnaDeployment.firstOutReactive, abi: abi.reactive, functionName: "agentCount" }).catch(() => null),
  ]);
  const data = { cash: cash.toString(), debt: debt.toString(), supply: supply.toString(), utilizationBps: Number(util), registeredAgents: agents === null ? null : Number(agents) };
  poolCache = { at: Date.now(), data };
  return data;
}

export function evidence() {
  const file = resolve(ROOT, "evidence/runs.jsonl");
  if (!existsSync(file)) return { runs: [], summary: null };
  const runs = readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
  const ok = runs.filter((r: { callback: unknown }) => r.callback);
  const ts = ok.map((r: { latencyS: number }) => r.latencyS);
  const bl = ok.map((r: { latencyBlocksS: number }) => r.latencyBlocksS);
  return {
    runs,
    summary: ok.length
      ? { delivered: ok.length, total: runs.length, timestamp: summarize(ts), blocks: summarize(bl), histogram: histogram(bl, 0.5) }
      : null,
  };
}
