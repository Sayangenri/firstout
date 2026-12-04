// Read-only analytics: indexes every pool, factory, router and agent event and aggregates them.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { formatEther, type Address, type Hex } from "viem";
import { abi, events, SKIP_REASONS, SYSTEM_CONTRACT } from "../../shared/abi.ts";
import { percentile } from "../../scripts/lib/stats.ts";
import { ROOT, base, baseClient, baseLogsClient, lasnaClient, lasnaDeployment } from "./chain.ts";

const BASE_BLOCK_S = 0.2;
const CHUNK = 49_999n; // publicnode allows 50k-block eth_getLogs ranges
/** The public RPC is load-balanced: a lagging backend can omit the newest logs. Re-scan this many blocks
 *  every pass and de-duplicate by (tx, logIndex), so late-arriving logs are never lost. */
const OVERLAP = 600n;
const seen = new Set<string>();
const fresh = (l: { transactionHash: Hex | null; logIndex: number | null }) => {
  const k = `${l.transactionHash}:${l.logIndex}`;
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
};

/** The pool was created in the first deployment (v1); FirstOut v2 contracts later. Scan from the pool's birth. */
const POOL_FROM_BLOCK = (() => {
  try {
    return BigInt(JSON.parse(readFileSync(resolve(ROOT, "deployments/v1/base-sepolia.json"), "utf8")).deployBlock);
  } catch {
    return BigInt(base.deployBlock);
  }
})();

type PoolEv = { kind: "Supply" | "Withdraw" | "Borrow" | "Repay"; block: number; tx: Hex; who: Address; amount: bigint };
type AgentEv = { agent: Address; owner: Address; block: number; tx: Hex; minChunk: bigint; expiry: bigint };
type AttemptEv = { agent: Address; success: boolean; exited: bigint; originTx: Hex; block: number; tx: Hex };
type BatchEv = { originTx: Hex; originBlock: number; block: number; tx: Hex; agents: number };
type SkipEv = { agent: Address; reason: number; originTx: Hex; block: number };

const store = {
  pool: [] as PoolEv[],
  agents: [] as AgentEv[],
  updates: 0,
  disarms: 0,
  attempts: [] as AttemptEv[],
  batches: [] as BatchEv[],
  skips: [] as SkipEv[],
  cursor: 0n,
  latest: 0n,
};

async function scan(from: bigint, to: bigint) {
  const range = { fromBlock: from, toBlock: to };
  const [poolLogs, factoryLogs, routerLogs] = await Promise.all([
    baseLogsClient.getLogs({ address: base.pool, events: [events.supply, events.withdraw, events.borrow, events.repay], ...range }),
    baseLogsClient.getLogs({ address: base.factory, events: [events.armed, events.updated, events.disarmed], ...range }),
    baseLogsClient.getLogs({ address: base.router, events: [events.batch, events.exitAttempt], ...range }),
  ]);
  for (const l of poolLogs) {
    if (!fresh(l)) continue;
    const a = l.args as Record<string, unknown>;
    if ((a.reserve as string)?.toLowerCase() !== base.usdc.toLowerCase()) continue;
    const who = (l.eventName === "Supply" ? a.onBehalfOf : l.eventName === "Repay" ? a.user : a.user ?? a.onBehalfOf) as Address;
    store.pool.push({ kind: l.eventName as PoolEv["kind"], block: Number(l.blockNumber), tx: l.transactionHash!, who, amount: a.amount as bigint });
  }
  for (const l of factoryLogs) {
    if (!fresh(l)) continue;
    const a = l.args as Record<string, unknown>;
    if (l.eventName === "AgentArmed") {
      store.agents.push({ agent: a.agent as Address, owner: a.owner as Address, block: Number(l.blockNumber), tx: l.transactionHash!, minChunk: a.minChunk as bigint, expiry: a.expiry as bigint });
    } else if (l.eventName === "AgentUpdated") store.updates++;
    else store.disarms++;
  }
  for (const l of routerLogs) {
    if (!fresh(l)) continue;
    const a = l.args as Record<string, unknown>;
    if (l.eventName === "Batch") {
      store.batches.push({ originTx: a.originTx as Hex, originBlock: Number(a.originBlock), block: Number(l.blockNumber), tx: l.transactionHash!, agents: Number(a.agents) });
    } else {
      store.attempts.push({ agent: a.agent as Address, success: a.success as boolean, exited: a.exited as bigint, originTx: a.originTx as Hex, block: Number(l.blockNumber), tx: l.transactionHash! });
    }
  }
  if (store.agents.length) {
    const skipLogs = await baseLogsClient.getLogs({ address: store.agents.map((x) => x.agent), event: events.skipped, ...range });
    for (const l of skipLogs) {
      if (!fresh(l)) continue;
      store.skips.push({ agent: l.address as Address, reason: Number(l.args.reason), originTx: l.args.originTx as Hex, block: Number(l.blockNumber) });
    }
  }
}

export async function tickAnalytics() {
  try {
    const latest = await baseLogsClient.getBlockNumber();
    if (store.cursor === 0n) store.cursor = POOL_FROM_BLOCK;
    else store.cursor = store.cursor > POOL_FROM_BLOCK + OVERLAP ? store.cursor - OVERLAP : POOL_FROM_BLOCK;
    while (store.cursor <= latest) {
      const to = store.cursor + CHUNK < latest ? store.cursor + CHUNK : latest;
      await scan(store.cursor, to);
      store.cursor = to + 1n;
    }
    store.latest = latest;
  } catch (e) {
    console.warn("analytics indexer:", (e as Error).message.split("\n")[0]);
  }
}

export function startAnalyticsIndexer(everyMs = 5_000) {
  const loop = () => void tickAnalytics().finally(() => setTimeout(loop, everyMs));
  loop();
}

// ------------------------------------------------------------------ live per-agent reads (cached)

type AgentLive = { armed: boolean; threshold: number; mode: number; amountValue: string; minChunk: string; expiry: number; cooldown: number; exitedTotal: string; ownerDaUsdc: string; allowance: string };
const liveCache = new Map<string, { at: number; v: AgentLive | null }>();

async function agentLive(agent: Address, owner: Address): Promise<AgentLive | null> {
  const c = liveCache.get(agent);
  if (c && Date.now() - c.at < 15_000) return c.v;
  try {
    const [armed, rules, exited, bal, allowance] = await Promise.all([
      baseClient.readContract({ address: agent, abi: abi.agent, functionName: "armed" }),
      baseClient.readContract({ address: agent, abi: abi.agent, functionName: "rules" }),
      baseClient.readContract({ address: agent, abi: abi.agent, functionName: "exitedTotal" }),
      baseClient.readContract({ address: base.aToken, abi: abi.erc20, functionName: "balanceOf", args: [owner] }),
      baseClient.readContract({ address: base.aToken, abi: abi.erc20, functionName: "allowance", args: [owner, agent] }),
    ]);
    const v: AgentLive = {
      armed,
      threshold: rules.utilizationThresholdBps,
      mode: rules.amountMode,
      amountValue: rules.amountValue.toString(),
      minChunk: rules.minChunk.toString(),
      expiry: Number(rules.expiry),
      cooldown: rules.cooldown,
      exitedTotal: exited.toString(),
      ownerDaUsdc: bal.toString(),
      allowance: allowance.toString(),
    };
    liveCache.set(agent, { at: Date.now(), v });
    return v;
  } catch {
    liveCache.set(agent, { at: Date.now(), v: null });
    return null;
  }
}

// ------------------------------------------------------------------ callback gas actually paid (receipts, cached)

/** Each Batch log sits in one callback tx on Base. Its gas is paid from the Router's callback reserves, so
 *  gasUsed × effectiveGasPrice is FirstOut's measured running cost per refill on the destination chain. */
const receiptCache = new Map<string, { gasUsed: bigint; wei: bigint }>();
async function callbackCosts(txs: Hex[]) {
  const missing = [...new Set(txs)].filter((h) => !receiptCache.has(h));
  for (let i = 0; i < missing.length; i += 10) {
    await Promise.all(
      missing.slice(i, i + 10).map(async (hash) => {
        try {
          const r = await baseClient.getTransactionReceipt({ hash });
          receiptCache.set(hash, { gasUsed: r.gasUsed, wei: r.gasUsed * r.effectiveGasPrice });
        } catch {
          /* retried next request */
        }
      }),
    );
  }
  const got = [...new Set(txs)].map((h) => receiptCache.get(h)).filter((x): x is { gasUsed: bigint; wei: bigint } => !!x);
  const wei = got.reduce((a, b) => a + b.wei, 0n);
  const gas = got.reduce((a, b) => a + b.gasUsed, 0n);
  return { measured: got.length, gasUsed: gas.toString(), ethPaid: formatEther(wei), avgGas: got.length ? Number(gas / BigInt(got.length)) : null };
}

// ------------------------------------------------------------------ aggregate

const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);
const s = (x: bigint) => x.toString();

export async function analytics() {
  const v2From = base.deployBlock;
  const isAgent = new Set(store.agents.map((a) => a.agent.toLowerCase()));
  const by = (k: PoolEv["kind"]) => store.pool.filter((e) => e.kind === k);
  const withdrawals = by("Withdraw");
  const viaFirstOut = withdrawals.filter((e) => isAgent.has(e.who.toLowerCase()));
  const refillsV2 = store.pool.filter((e) => (e.kind === "Repay" || e.kind === "Supply") && e.block >= v2From);

  const [cash, debt, supply, util, rcCount, rcBal, rcRes, rcDebt, rDebt, rRes] = await Promise.all([
    baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: "availableLiquidity", args: [base.usdc] }),
    baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: "totalDebt", args: [base.usdc] }),
    baseClient.readContract({ address: base.aToken, abi: abi.erc20, functionName: "totalSupply" }),
    baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: "utilizationBps", args: [base.usdc] }),
    lasnaClient.readContract({ address: lasnaDeployment.firstOutReactive, abi: abi.reactive, functionName: "agentCount" }).catch(() => null),
    lasnaClient.getBalance({ address: lasnaDeployment.firstOutReactive }).catch(() => null),
    lasnaClient.readContract({ address: SYSTEM_CONTRACT, abi: abi.payable, functionName: "reserves", args: [lasnaDeployment.firstOutReactive] }).catch(() => null),
    lasnaClient.readContract({ address: SYSTEM_CONTRACT, abi: abi.payable, functionName: "debt", args: [lasnaDeployment.firstOutReactive] }).catch(() => null),
    baseClient.readContract({ address: base.callbackProxy, abi: abi.payable, functionName: "debt", args: [base.router] }).catch(() => null),
    baseClient.readContract({ address: base.callbackProxy, abi: abi.payable, functionName: "reserves", args: [base.router] }).catch(() => null),
  ]);

  const lives = await Promise.all(store.agents.map((a) => agentLive(a.agent, a.owner)));
  const costs = await callbackCosts(store.batches.map((b) => b.tx));
  const ownerOf = new Map(store.agents.map((a) => [a.agent.toLowerCase(), a.owner]));
  const exits = store.attempts
    .filter((x) => x.success && x.exited > 0n)
    .sort((a, b) => a.block - b.block)
    .map((x) => ({ block: x.block, tx: x.tx, agent: x.agent, owner: ownerOf.get(x.agent.toLowerCase()) ?? x.agent, amount: s(x.exited) }));
  const skipReasonCounts: Record<string, number> = {};
  for (const k of store.skips) skipReasonCounts[SKIP_REASONS[k.reason] ?? `reason ${k.reason}`] = (skipReasonCounts[SKIP_REASONS[k.reason] ?? `reason ${k.reason}`] ?? 0) + 1;

  const agents = store.agents.map((a, i) => {
    const key = a.agent.toLowerCase();
    const att = store.attempts.filter((x) => x.agent.toLowerCase() === key);
    const wins = att.filter((x) => x.success && x.exited > 0n);
    const sk = store.skips.filter((x) => x.agent.toLowerCase() === key);
    const reasons: Record<string, number> = {};
    for (const k of sk) reasons[SKIP_REASONS[k.reason] ?? `${k.reason}`] = (reasons[SKIP_REASONS[k.reason] ?? `${k.reason}`] ?? 0) + 1;
    const last = Math.max(a.block, ...att.map((x) => x.block));
    return {
      agent: a.agent,
      owner: a.owner,
      createdBlock: a.block,
      createdTx: a.tx,
      attempts: att.length,
      wins: wins.length,
      exited: s(sum(wins.map((x) => x.exited))),
      skips: sk.length,
      skipReasons: reasons,
      failed: att.filter((x) => !x.success).length,
      lastActivityBlock: last,
      live: lives[i],
    };
  });

  const nowSec = Math.floor(Date.now() / 1000);
  const armedNow = agents.filter((a) => a.live?.armed && a.live.expiry > nowSec).length;
  const latBlocks = store.batches.map((b) => (b.block - b.originBlock) * BASE_BLOCK_S);
  const exitedTotal = sum(store.attempts.filter((x) => x.success).map((x) => x.exited));
  const batchesWithWin = new Set(store.attempts.filter((x) => x.success && x.exited > 0n).map((x) => x.originTx));

  const recent = [
    ...store.pool.map((e) => ({ block: e.block, tx: e.tx, type: e.kind, amount: s(e.amount), who: e.who, viaFirstOut: e.kind === "Withdraw" && isAgent.has(e.who.toLowerCase()) })),
    ...store.agents.map((a) => ({ block: a.block, tx: a.tx, type: "AgentCreated", amount: null as string | null, who: a.owner, viaFirstOut: false })),
  ]
    .sort((x, y) => y.block - x.block)
    .slice(0, 20);

  return {
    indexedFromBlock: Number(POOL_FROM_BLOCK),
    indexedToBlock: Number(store.latest),
    v2FromBlock: v2From,
    pool: {
      cash: s(cash),
      debt: s(debt),
      supply: s(supply),
      utilizationBps: Number(util),
      supplied: { count: by("Supply").length, total: s(sum(by("Supply").map((e) => e.amount))) },
      withdrawn: { count: withdrawals.length, total: s(sum(withdrawals.map((e) => e.amount))) },
      withdrawnViaFirstOut: { count: viaFirstOut.length, total: s(sum(viaFirstOut.map((e) => e.amount))) },
      borrowed: { count: by("Borrow").length, total: s(sum(by("Borrow").map((e) => e.amount))) },
      repaid: { count: by("Repay").length, total: s(sum(by("Repay").map((e) => e.amount))) },
      uniqueLenders: new Set(by("Supply").map((e) => e.who.toLowerCase())).size,
      uniqueBorrowers: new Set(by("Borrow").map((e) => e.who.toLowerCase())).size,
    },
    agents: {
      created: store.agents.length,
      armedNow,
      registeredOnLasna: rcCount === null ? null : Number(rcCount),
      ruleUpdates: store.updates,
      disarms: store.disarms,
      list: agents,
    },
    firstout: {
      refillsSeen: refillsV2.length,
      callbacksDelivered: store.batches.length,
      exitAttempts: store.attempts.length,
      successfulExits: store.attempts.filter((x) => x.success && x.exited > 0n).length,
      skipped: store.skips.length,
      failed: store.attempts.filter((x) => !x.success).length,
      exitedTotal: s(exitedTotal),
      refillsWithAnExit: batchesWithWin.size,
      skipReasons: skipReasonCounts,
      latencyBlocksS: latBlocks.length
        ? { p50: percentile(latBlocks, 50), p95: percentile(latBlocks, 95), max: Math.max(...latBlocks), n: latBlocks.length }
        : null,
    },
    funding: {
      reactive: { balance: rcBal === null ? null : formatEther(rcBal), reserves: rcRes === null ? null : formatEther(rcRes), debt: rcDebt === null ? null : formatEther(rcDebt) },
      router: { reserves: rRes === null ? null : formatEther(rRes), debt: rDebt === null ? null : formatEther(rDebt) },
    },
    /** Inputs for the revenue model. FirstOut's contracts charge no fee today; the page applies a proposed
     *  success fee to these real exits and sets it against the real callback gas below. */
    revenue: { exits, callbacks: { count: store.batches.length, ...costs } },
    recent,
  };
}
