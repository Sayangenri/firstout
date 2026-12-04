// Read-only indexer: follows one origin event across Base Sepolia → Lasna → Base Sepolia and computes latency.
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { decodeEventLog, type Hex, type Log } from "viem";
import { abi, events, SKIP_REASONS } from "../../shared/abi.ts";
import { summarize, histogram } from "../../scripts/lib/stats.ts";
import { ROOT, base, baseClient, baseLogsClient, lasnaClient, lasnaDeployment } from "./chain.ts";

const BASE_BLOCK_S = 0.2;

export type Trace = {
  originTx: Hex;
  origin: { block: number; ts: number; kind: "Repay" | "Supply" | "other"; amount: string | null } | null;
  reactive: { tx: Hex; block: number; ts: number; agents: number; dispatched: boolean } | null;
  /** cashBefore = pool cash in the block before the callback, i.e. what the batch could take. */
  callback: { tx: Hex; block: number; ts: number; gasUsed: number; cashBefore: string | null } | null;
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
    baseClient.getLogs({ address: base.router, event: events.batch, args: { originTx }, fromBlock: receipt.blockNumber, toBlock: to }),
    findReactive(originTx, Number(ob.timestamp)),
  ]);

  if (rcLogs) t.reactive = rcLogs;
  const cb = cbLogs[0];
  if (cb) {
    const [cbReceipt, cbBlock] = await Promise.all([
      baseClient.getTransactionReceipt({ hash: cb.transactionHash! }),
      baseClient.getBlock({ blockNumber: cb.blockNumber! }),
    ]);
    const cashBefore = await baseClient
      .readContract({ address: base.pool, abi: abi.pool, functionName: "availableLiquidity", args: [base.usdc], blockNumber: cb.blockNumber! - 1n })
      .then((v) => v.toString())
      .catch(() => null);
    t.callback = { tx: cb.transactionHash!, block: Number(cb.blockNumber), ts: Number(cbBlock.timestamp), gasUsed: Number(cbReceipt.gasUsed), cashBefore };
    t.exits = parseExits(cbReceipt.logs);
    t.latencyS = t.callback.ts - t.origin.ts;
    t.latencyBlocksS = Number(((t.callback.block - t.origin.block) * BASE_BLOCK_S).toFixed(1));
  }
  // Complete when the callback is in and the reactive tx is known, or when Lasna decided not to dispatch.
  t.complete = (!!t.callback && !!t.reactive) || (!!t.reactive && !t.reactive.dispatched);
  if (t.complete) done.set(originTx, t);
  return t;
}

async function findReactive(originTx: Hex, originTs: number): Promise<Trace["reactive"]> {
  // Lasna makes ~1 block/s: start a little before the origin time so older events are found too.
  const latest = await lasnaClient.getBlockNumber();
  const back = BigInt(Math.max(600, Math.floor(Date.now() / 1000) - originTs + 600));
  const fromBlock = latest > back ? latest - back : 0n;
  const topic = BigInt(originTx);
  const [disp, none] = await Promise.all([
    lasnaClient.getLogs({ address: lasnaDeployment.firstOutReactive, event: events.dispatched, args: { originTx: topic }, fromBlock }),
    lasnaClient.getLogs({ address: lasnaDeployment.firstOutReactive, event: events.noEligible, args: { originTx: topic }, fromBlock }),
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

// ------------------------------------------------------------------ cash-in poller (every Repay/Supply into the pool)

export type CashIn = { tx: Hex; block: number; kind: "Repay" | "Supply"; amount: string };
const cashIns: CashIn[] = [];
let cursorBlock = 0n;

const fromBlock = BigInt(base.deployBlock);

/** One pass over the pool's Repay/Supply events (read-only); the first pass backfills from the deployment block. */
export async function tickCashIns() {
  try {
    const latest = await baseLogsClient.getBlockNumber();
    // Re-scan the last ~2 min each pass: the load-balanced RPC can omit the newest logs (dedupe by tx below).
    if (cursorBlock === 0n) cursorBlock = fromBlock;
    else cursorBlock = cursorBlock > fromBlock + 600n ? cursorBlock - 600n : fromBlock;
    while (cursorBlock <= latest) {
      const to = cursorBlock + 49_999n < latest ? cursorBlock + 49_999n : latest; // publicnode allows 50k-block ranges
      const [repays, supplies] = await Promise.all([
        baseLogsClient.getLogs({ address: base.pool, event: events.repay, args: { reserve: base.usdc }, fromBlock: cursorBlock, toBlock: to }),
        baseLogsClient.getLogs({ address: base.pool, event: events.supply, args: { reserve: base.usdc }, fromBlock: cursorBlock, toBlock: to }),
      ]);
      for (const l of [...repays, ...supplies]) {
        if (cashIns.some((c) => c.tx === l.transactionHash)) continue;
        cashIns.push({ tx: l.transactionHash!, block: Number(l.blockNumber), kind: l.eventName as CashIn["kind"], amount: l.args.amount!.toString() });
      }
      cashIns.sort((a, b) => b.block - a.block);
      cashIns.length = Math.min(cashIns.length, 200);
      cursorBlock = to + 1n;
    }
  } catch (e) {
    console.warn("cash-in indexer:", (e as Error).message.split("\n")[0]);
  }
}

/** Polls the pool's Repay/Supply events (read-only). Backfills from the deployment block on start. */
export function startCashInIndexer(everyMs = 4_000) {
  const loop = () => void tickCashIns().finally(() => setTimeout(loop, everyMs));
  loop();
}

export function recentCashIns(limit = 20) {
  return cashIns.slice(0, limit);
}

// ------------------------------------------------------------------ per-agent activity

export type AgentStage = "done" | "no" | "pending";
export type AgentActivityRow = {
  originTx: Hex;
  block: number;
  kind: string;
  amount: string;
  stages: { repayDetected: AgentStage; callbackSubmitted: AgentStage; callbackDelivered: AgentStage; exitAttempted: AgentStage };
  outcome: "withdrawn" | "skipped" | "failed" | "not-selected" | "no-callback" | "pending";
  withdrawn: string | null;
  reason: string | null;
  explanation: string;
  position: number | null; // 1-based order of this agent inside the callback batch
  batchSize: number | null;
  cashBefore: string | null;
  takenBeforeYou: string | null;
  reactiveTx: Hex | null;
  callbackTx: Hex | null;
};

const fmt = (raw: bigint | string) => (Number(raw) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 });

function explainSkip(reason: string, takenBefore: bigint, cashBefore: bigint | null, position: number): string {
  switch (reason) {
    case "Disarmed":
      return "Your agent was disarmed, so it ignored this refill.";
    case "Expired":
      return "Your rules had expired. Save new rules to re-arm.";
    case "Cooldown":
      return "Your agent was still in its cooldown after the previous exit.";
    case "BelowThreshold":
      return "After this refill the pool was below your utilization threshold, so the pool wasn't frozen any more and the agent stood down.";
    case "BelowMinChunk":
      if (cashBefore !== null && position > 1 && takenBefore >= cashBefore) {
        return `Cash was already gone: ${position - 1} agent(s) ahead of you in this batch took all ${fmt(cashBefore)} dUSDC. The lead rotates each refill.`;
      }
      return "The amount your agent could take was 0 or below your minimum chunk (cash left, your daUSDC, your approval, or your rule limit).";
    default:
      return reason;
  }
}

const createdAt = new Map<string, number | null>();

/** Block where the factory created this agent (AgentArmed), or null if it isn't a FirstOut agent. Cached. */
async function agentCreatedBlock(agent: Hex): Promise<number | null> {
  const key = agent.toLowerCase();
  if (createdAt.has(key)) return createdAt.get(key)!;
  const latest = await baseLogsClient.getBlockNumber();
  for (let from = BigInt(base.deployBlock); from <= latest; from += 50_000n) {
    const to = from + 49_999n < latest ? from + 49_999n : latest;
    const logs = await baseLogsClient.getLogs({ address: base.factory, event: events.armed, args: { agent }, fromBlock: from, toBlock: to });
    if (logs.length) {
      createdAt.set(key, Number(logs[0].blockNumber));
      return Number(logs[0].blockNumber);
    }
  }
  createdAt.set(key, null);
  return null;
}

export async function agentActivity(agent: Hex, limit = 12): Promise<{ registry: unknown; createdBlock: number | null; rows: AgentActivityRow[] }> {
  const a = agent.toLowerCase();
  const createdBlock = await agentCreatedBlock(agent).catch(() => null);
  // Only refills after the agent existed are relevant to it.
  const items = recentCashIns(200).filter((c) => createdBlock === null || c.block > createdBlock).slice(0, limit);
  const traces = await Promise.all(items.map((c) => trace(c.tx).catch(() => null)));
  const rows: AgentActivityRow[] = items.map((c, i) => {
    const t = traces[i];
    const row: AgentActivityRow = {
      originTx: c.tx,
      block: c.block,
      kind: c.kind,
      amount: c.amount,
      stages: { repayDetected: "pending", callbackSubmitted: "pending", callbackDelivered: "pending", exitAttempted: "pending" },
      outcome: "pending",
      withdrawn: null,
      reason: null,
      explanation: "Waiting for Reactive…",
      position: null,
      batchSize: null,
      cashBefore: t?.callback?.cashBefore ?? null,
      takenBeforeYou: null,
      reactiveTx: t?.reactive?.tx ?? null,
      callbackTx: t?.callback?.tx ?? null,
    };
    if (!t?.reactive) return row;
    row.stages.repayDetected = "done";
    if (!t.reactive.dispatched) {
      row.stages.callbackSubmitted = "no";
      row.stages.callbackDelivered = "no";
      row.stages.exitAttempted = "no";
      row.outcome = "no-callback";
      row.explanation = "Reactive saw the refill but no armed agent was eligible (min chunk, expiry or disarmed), so no callback was sent.";
      return row;
    }
    row.stages.callbackSubmitted = "done";
    if (!t.callback) {
      row.explanation = "Callback requested on Lasna, waiting for delivery on Base…";
      return row;
    }
    row.stages.callbackDelivered = "done";
    row.batchSize = t.exits.length;
    const idx = t.exits.findIndex((e) => e.agent.toLowerCase() === a);
    if (idx < 0) {
      row.stages.exitAttempted = "no";
      row.outcome = "not-selected";
      row.explanation = "This callback didn't include your agent: Reactive didn't select it (min chunk above the refill, expired, disarmed, or beyond the batch cap).";
      return row;
    }
    row.stages.exitAttempted = "done";
    row.position = idx + 1;
    const taken = t.exits.slice(0, idx).reduce((s, e) => s + BigInt(e.amount), 0n);
    row.takenBeforeYou = taken.toString();
    const me = t.exits[idx];
    if (!me.success) {
      row.outcome = "failed";
      row.reason = "reverted";
      row.explanation = "The exit call reverted. Nothing moved; the Router continued with the other agents.";
    } else if (BigInt(me.amount) > 0n) {
      row.outcome = "withdrawn";
      row.withdrawn = me.amount;
      row.explanation = `Withdrew ${fmt(me.amount)} dUSDC to the owner's wallet.`;
    } else {
      row.outcome = "skipped";
      row.reason = me.skipped ?? "unknown";
      row.explanation = explainSkip(row.reason, taken, t.callback.cashBefore ? BigInt(t.callback.cashBefore) : null, idx + 1);
    }
    return row;
  });

  // Where the agent sits in the Reactive registry (Lasna) and who leads the next batch.
  const rc = lasnaDeployment.firstOutReactive;
  const registry = await (async () => {
    try {
      const [info, count, cursor] = await Promise.all([
        lasnaClient.readContract({ address: rc, abi: abi.reactive, functionName: "agentInfo", args: [agent] }),
        lasnaClient.readContract({ address: rc, abi: abi.reactive, functionName: "agentCount" }),
        lasnaClient.readContract({ address: rc, abi: abi.reactive, functionName: "cursor" }),
      ]);
      const n = Number(count);
      const list = await Promise.all(Array.from({ length: Math.min(n, 50) }, (_, k) => lasnaClient.readContract({ address: rc, abi: abi.reactive, functionName: "agents", args: [BigInt(k)] })));
      const start = n === 0 ? 0 : Number(cursor) % n;
      const order = Array.from({ length: list.length }, (_, k) => list[(start + k) % list.length]);
      const nextPosition = order.findIndex((x) => x.toLowerCase() === a);
      const [minChunk, expiry, active, known] = info as readonly [bigint, bigint, boolean, boolean];
      return { known, active, minChunk: minChunk.toString(), expiry: Number(expiry), registeredAgents: n, nextPosition: nextPosition < 0 ? null : nextPosition + 1 };
    } catch {
      return null;
    }
  })();
  return { registry, createdBlock, rows };
}
