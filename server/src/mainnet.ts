// Read-only MAINNET tracker: FirstOut listening on the real Aave V3 USDC market (Base 8453) from Reactive
// mainnet (1597). Separate from the testnet indexer, which stays the source for the demo numbers.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPublicClient, defineChain, formatEther, http, type Address, type Hex } from "viem";
import { base as baseChain } from "viem/chains";
import { abi, events, SKIP_REASONS, SYSTEM_CONTRACT } from "../../shared/abi.ts";
import { percentile } from "../../scripts/lib/stats.ts";
import { ROOT } from "./chain.ts";

const BASE_BLOCK_S = 0.2;
const read = (f: string) => (existsSync(resolve(ROOT, f)) ? JSON.parse(readFileSync(resolve(ROOT, f), "utf8")) : null);
const baseDep = read("deployments/base-mainnet.json") as
  | { deployBlock: number; pool: Address; usdc: Address; aToken: Address; factory: Address; router: Address; callbackProxy: Address }
  | null;
const rcDep = read("deployments/reactive-mainnet.json") as { deployBlock: number; firstOutReactive: Address; initialFunding?: string } | null;

const reactive = defineChain({
  id: 1597,
  name: "Reactive",
  nativeCurrency: { name: "REACT", symbol: "REACT", decimals: 18 },
  rpcUrls: { default: { http: [process.env.REACTIVE_MAINNET_RPC ?? "https://mainnet-rpc.rnk.dev/"] } },
});
const baseRead = createPublicClient({ chain: baseChain, transport: http(process.env.BASE_MAINNET_RPC ?? "https://mainnet.base.org") });
const baseLogs = createPublicClient({ chain: baseChain, transport: http(process.env.BASE_MAINNET_LOGS_RPC ?? "https://base-rpc.publicnode.com") });
const rcClient = createPublicClient({ chain: reactive, transport: http(reactive.rpcUrls.default.http[0]) });

const seen = new Set<string>();
const fresh = (l: { transactionHash: Hex | null; logIndex: number | null }) => {
  const k = `${l.transactionHash}:${l.logIndex}`;
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
};

type Dispatch = { originTx: Hex; amount: bigint; agents: number; requested: boolean; rcTx: Hex; rcBlock: number };
type Batch = { originTx: Hex; originBlock: number; block: number; tx: Hex };
const st = {
  dispatched: [] as Dispatch[],
  noEligible: [] as { amount: bigint }[],
  ignored: 0,
  batches: [] as Batch[],
  attempts: [] as { agent: Address; success: boolean; exited: bigint; originTx: Hex; tx: Hex }[],
  skips: [] as { agent: Address; reason: number; originTx: Hex }[],
  agents: [] as { agent: Address; owner: Address; block: number; tx: Hex }[],
  baseCursor: 0n,
  rcCursor: 0n,
};

async function scanBase(from: bigint, to: bigint) {
  const range = { fromBlock: from, toBlock: to };
  const [r, f] = await Promise.all([
    baseLogs.getLogs({ address: baseDep!.router, events: [events.batch, events.exitAttempt], ...range }),
    baseLogs.getLogs({ address: baseDep!.factory, event: events.armed, ...range }),
  ]);
  for (const l of f) if (fresh(l)) st.agents.push({ agent: l.args.agent as Address, owner: l.args.owner as Address, block: Number(l.blockNumber), tx: l.transactionHash! });
  for (const l of r) {
    if (!fresh(l)) continue;
    const a = l.args as Record<string, unknown>;
    if (l.eventName === "Batch") st.batches.push({ originTx: a.originTx as Hex, originBlock: Number(a.originBlock), block: Number(l.blockNumber), tx: l.transactionHash! });
    else st.attempts.push({ agent: a.agent as Address, success: a.success as boolean, exited: a.exited as bigint, originTx: a.originTx as Hex, tx: l.transactionHash! });
  }
  if (st.agents.length) {
    const sk = await baseLogs.getLogs({ address: st.agents.map((x) => x.agent), event: events.skipped, ...range });
    for (const l of sk) if (fresh(l)) st.skips.push({ agent: l.address as Address, reason: Number(l.args.reason), originTx: l.args.originTx as Hex });
  }
}

async function scanReactive(from: bigint, to: bigint) {
  const logs = await rcClient.getLogs({ address: rcDep!.firstOutReactive, events: [events.dispatched, events.noEligible, events.ignored], fromBlock: from, toBlock: to });
  for (const l of logs) {
    if (!fresh(l)) continue;
    const a = l.args as Record<string, unknown>;
    if (l.eventName === "Dispatched") {
      st.dispatched.push({ originTx: `0x${(a.originTx as bigint).toString(16).padStart(64, "0")}` as Hex, amount: a.amount as bigint, agents: Number(a.agentCount), requested: a.requested as boolean, rcTx: l.transactionHash!, rcBlock: Number(l.blockNumber) });
    } else if (l.eventName === "NoEligibleAgents") st.noEligible.push({ amount: a.amount as bigint });
    else st.ignored++;
  }
}

/** Walk a chain in fixed chunks, re-scanning an overlap each pass (load-balanced RPCs can lag). */
async function walk(cursor: bigint, start: bigint, latest: bigint, chunk: bigint, overlap: bigint, scan: (a: bigint, b: bigint) => Promise<void>) {
  let c = cursor === 0n ? start : cursor > start + overlap ? cursor - overlap : start;
  while (c <= latest) {
    const to = c + chunk < latest ? c + chunk : latest;
    await scan(c, to);
    c = to + 1n;
  }
  return c;
}

export function startMainnetTracker(everyMs = 20_000) {
  if (!baseDep || !rcDep || baseDep.router === "0x0000000000000000000000000000000000000000") return;
  const tick = async () => {
    try {
      const [bl, rl] = await Promise.all([baseLogs.getBlockNumber(), rcClient.getBlockNumber()]);
      st.baseCursor = await walk(st.baseCursor, BigInt(baseDep.deployBlock), bl, 9_999n, 600n, scanBase);
      st.rcCursor = await walk(st.rcCursor, BigInt(rcDep.deployBlock), rl, 9_000n, 300n, scanReactive);
    } catch (e) {
      console.warn("mainnet tracker:", (e as Error).message.split("\n")[0]);
    } finally {
      setTimeout(tick, everyMs);
    }
  };
  void tick();
}

const receipts = new Map<string, { wei: bigint; ts: number }>();
const blockTs = new Map<number, number>();
async function ts(block: number) {
  if (!blockTs.has(block)) blockTs.set(block, Number((await baseRead.getBlock({ blockNumber: BigInt(block) })).timestamp));
  return blockTs.get(block)!;
}

export async function mainnet() {
  if (!baseDep || !rcDep) return { deployed: false as const };
  const [cash, supply, rcBal, rcDebt, routerRes] = await Promise.all([
    baseRead.readContract({ address: baseDep.usdc, abi: abi.erc20, functionName: "balanceOf", args: [baseDep.aToken] }),
    baseRead.readContract({ address: baseDep.aToken, abi: abi.erc20, functionName: "totalSupply" }),
    rcClient.getBalance({ address: rcDep.firstOutReactive }).catch(() => null),
    rcClient.readContract({ address: SYSTEM_CONTRACT, abi: abi.payable, functionName: "debt", args: [rcDep.firstOutReactive] }).catch(() => null),
    baseRead.readContract({ address: baseDep.callbackProxy, abi: abi.payable, functionName: "reserves", args: [baseDep.router] }).catch(() => null),
  ]);

  const loops = [];
  for (const b of [...st.batches].sort((x, y) => y.block - x.block).slice(0, 25)) {
    try {
      if (!receipts.has(b.tx)) {
        const r = await baseRead.getTransactionReceipt({ hash: b.tx });
        receipts.set(b.tx, { wei: r.gasUsed * r.effectiveGasPrice, ts: await ts(b.block) });
      }
    } catch {
      /* retried next request */
    }
    const d = st.dispatched.find((x) => x.originTx.toLowerCase() === b.originTx.toLowerCase());
    const sk = st.skips.filter((x) => x.originTx.toLowerCase() === b.originTx.toLowerCase());
    const ex = st.attempts.filter((x) => x.originTx.toLowerCase() === b.originTx.toLowerCase() && x.success && x.exited > 0n);
    const originTs = await ts(b.originBlock).catch(() => null);
    const cbTs = receipts.get(b.tx)?.ts ?? null;
    loops.push({
      originTx: b.originTx,
      originBlock: b.originBlock,
      refill: d ? d.amount.toString() : null,
      reactiveTx: d?.rcTx ?? null,
      callbackTx: b.tx,
      callbackBlock: b.block,
      latencyBlocksS: (b.block - b.originBlock) * BASE_BLOCK_S,
      latencyTsS: originTs !== null && cbTs !== null ? cbTs - originTs : null,
      outcome: ex.length ? `exited ${ex.reduce((a, x) => a + x.exited, 0n)}` : sk.length ? `skipped: ${SKIP_REASONS[sk[0].reason] ?? sk[0].reason}` : "no attempt",
    });
  }

  const lat = st.batches.map((b) => (b.block - b.originBlock) * BASE_BLOCK_S);
  const exited = st.attempts.filter((x) => x.success).reduce((a, x) => a + x.exited, 0n);
  const cbWei = [...receipts.values()].reduce((a, x) => a + x.wei, 0n);
  const funded = rcDep.initialFunding ? Number(rcDep.initialFunding) : null;
  const skipReasons: Record<string, number> = {};
  for (const k of st.skips) skipReasons[SKIP_REASONS[k.reason] ?? `${k.reason}`] = (skipReasons[SKIP_REASONS[k.reason] ?? `${k.reason}`] ?? 0) + 1;

  return {
    deployed: true as const,
    addresses: { reactive: rcDep.firstOutReactive, factory: baseDep.factory, router: baseDep.router, pool: baseDep.pool, agents: st.agents.map((a) => a.agent) },
    aave: { cash: cash.toString(), supply: supply.toString(), utilizationBps: supply === 0n ? 0 : Number(((supply - cash) * 10_000n) / supply) },
    reactive: {
      eventsSeen: st.dispatched.length + st.noEligible.length,
      dispatched: st.dispatched.length,
      belowMinChunk: st.noEligible.length,
      ignored: st.ignored,
      balance: rcBal === null ? null : formatEther(rcBal),
      spent: rcBal === null || funded === null ? null : (funded - Number(formatEther(rcBal))).toFixed(4),
      debt: rcDebt === null ? null : formatEther(rcDebt),
    },
    callbacks: {
      delivered: st.batches.length,
      exitAttempts: st.attempts.length,
      successfulExits: st.attempts.filter((x) => x.success && x.exited > 0n).length,
      skipped: st.skips.length,
      skipReasons,
      exitedUsdc: exited.toString(),
      gasPaidEth: formatEther(cbWei),
      routerReservesEth: routerRes === null ? null : formatEther(routerRes),
      latencyBlocksS: lat.length ? { p50: percentile(lat, 50), p95: percentile(lat, 95), n: lat.length } : null,
    },
    revenueUsdc: "0",
    loops,
  };
}
