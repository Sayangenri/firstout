// Read-only MAINNET tracker: FirstOut listening on real lending markets on Base (Aave V3, Compound V3,
// Morpho Blue), each watched by its own FirstOutReactive on Reactive mainnet. Separate from the testnet
// indexer, which stays the source for the demo numbers.
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createPublicClient, defineChain, formatEther, http, parseAbi, type Address, type Hex } from "viem";
import { base as baseChain } from "viem/chains";
import { abi, events, SKIP_REASONS, SYSTEM_CONTRACT } from "../../shared/abi.ts";
import { percentile } from "../../scripts/lib/stats.ts";
import { ROOT } from "./chain.ts";

const BASE_BLOCK_S = 0.2;
const read = (f: string) => (existsSync(resolve(ROOT, f)) ? JSON.parse(readFileSync(resolve(ROOT, f), "utf8")) : null);

type BaseDep = { deployBlock: number; pool: Address; usdc: Address; aToken?: Address; market?: Hex; factory: Address; router: Address; callbackProxy: Address };
type RcDep = { deployBlock: number; firstOutReactive: Address; initialFunding?: string; topUps?: string };
type Protocol = "aave" | "compound" | "morpho";

/** Every mainnet market FirstOut watches. Testnet deployments are not listed here. */
const STACKS: { id: Protocol; name: string; market: string; base: string; rc: string }[] = [
  { id: "aave", name: "Aave V3", market: "USDC", base: "deployments/base-mainnet.json", rc: "deployments/reactive-mainnet.json" },
  { id: "compound", name: "Compound V3", market: "cUSDCv3", base: "deployments/compound-base-mainnet.json", rc: "deployments/compound-reactive-mainnet.json" },
  { id: "morpho", name: "Morpho Blue", market: "WETH / USDC", base: "deployments/morpho-base-mainnet.json", rc: "deployments/morpho-reactive-mainnet.json" },
];

const reactive = defineChain({
  id: 1597,
  name: "Reactive",
  nativeCurrency: { name: "REACT", symbol: "REACT", decimals: 18 },
  rpcUrls: { default: { http: [process.env.REACTIVE_MAINNET_RPC ?? "https://mainnet-rpc.rnk.dev/"] } },
});
const baseRead = createPublicClient({ chain: baseChain, transport: http(process.env.BASE_MAINNET_RPC ?? "https://mainnet.base.org") });
const baseLogs = createPublicClient({ chain: baseChain, transport: http(process.env.BASE_MAINNET_LOGS_RPC ?? "https://base-rpc.publicnode.com") });
const rcClient = createPublicClient({ chain: reactive, transport: http(reactive.rpcUrls.default.http[0]) });

const cometAbi = parseAbi(["function getUtilization() view returns (uint256)"]);
const morphoAbi = parseAbi(["function market(bytes32) view returns (uint128,uint128,uint128,uint128,uint128,uint128)"]);

type State = {
  dispatched: { originTx: Hex; amount: bigint; rcTx: Hex }[];
  noEligible: number;
  ignored: number;
  batches: { originTx: Hex; originBlock: number; block: number; tx: Hex }[];
  attempts: { agent: Address; success: boolean; exited: bigint; originTx: Hex }[];
  skips: { agent: Address; reason: number; originTx: Hex }[];
  agents: { agent: Address; owner: Address; block: number }[];
  baseCursor: bigint;
  rcCursor: bigint;
};
const fresh = (seen: Set<string>, l: { transactionHash: Hex | null; logIndex: number | null }) => {
  const k = `${l.transactionHash}:${l.logIndex}`;
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
};

class Stack {
  st: State = { dispatched: [], noEligible: 0, ignored: 0, batches: [], attempts: [], skips: [], agents: [], baseCursor: 0n, rcCursor: 0n };
  seen = new Set<string>();
  constructor(
    readonly meta: (typeof STACKS)[number],
    readonly base: BaseDep,
    readonly rc: RcDep,
  ) {}

  async scanBase(from: bigint, to: bigint) {
    const range = { fromBlock: from, toBlock: to };
    const [r, f] = await Promise.all([
      baseLogs.getLogs({ address: this.base.router, events: [events.batch, events.exitAttempt], ...range }),
      baseLogs.getLogs({ address: this.base.factory, event: events.armed, ...range }),
    ]);
    for (const l of f) if (fresh(this.seen, l)) this.st.agents.push({ agent: l.args.agent as Address, owner: l.args.owner as Address, block: Number(l.blockNumber) });
    for (const l of r) {
      if (!fresh(this.seen, l)) continue;
      const a = l.args as Record<string, unknown>;
      if (l.eventName === "Batch") this.st.batches.push({ originTx: a.originTx as Hex, originBlock: Number(a.originBlock), block: Number(l.blockNumber), tx: l.transactionHash! });
      else this.st.attempts.push({ agent: a.agent as Address, success: a.success as boolean, exited: a.exited as bigint, originTx: a.originTx as Hex });
    }
    if (this.st.agents.length) {
      const sk = await baseLogs.getLogs({ address: this.st.agents.map((x) => x.agent), event: events.skipped, ...range });
      for (const l of sk) if (fresh(this.seen, l)) this.st.skips.push({ agent: l.address as Address, reason: Number(l.args.reason), originTx: l.args.originTx as Hex });
    }
  }

  async scanReactive(from: bigint, to: bigint) {
    const logs = await rcClient.getLogs({ address: this.rc.firstOutReactive, events: [events.dispatched, events.noEligible, events.ignored], fromBlock: from, toBlock: to });
    for (const l of logs) {
      if (!fresh(this.seen, l)) continue;
      const a = l.args as Record<string, unknown>;
      if (l.eventName === "Dispatched") {
        this.st.dispatched.push({ originTx: `0x${(a.originTx as bigint).toString(16).padStart(64, "0")}` as Hex, amount: a.amount as bigint, rcTx: l.transactionHash! });
      } else if (l.eventName === "NoEligibleAgents") this.st.noEligible++;
      else this.st.ignored++;
    }
  }

  async tick(bl: bigint, rl: bigint) {
    this.st.baseCursor = await walk(this.st.baseCursor, BigInt(this.base.deployBlock), bl, 9_999n, 600n, (a, b) => this.scanBase(a, b));
    this.st.rcCursor = await walk(this.st.rcCursor, BigInt(this.rc.deployBlock), rl, 9_000n, 300n, (a, b) => this.scanReactive(a, b));
  }

  async utilizationBps(): Promise<number | null> {
    try {
      if (this.meta.id === "compound") {
        return Number((await baseRead.readContract({ address: this.base.pool, abi: cometAbi, functionName: "getUtilization" })) / 10n ** 14n);
      }
      if (this.meta.id === "morpho") {
        const m = await baseRead.readContract({ address: this.base.pool, abi: morphoAbi, functionName: "market", args: [this.base.market!] });
        return m[0] === 0n ? 0 : Number((m[2] * 10_000n) / m[0]);
      }
      const [cash, supply] = await Promise.all([
        baseRead.readContract({ address: this.base.usdc, abi: abi.erc20, functionName: "balanceOf", args: [this.base.aToken!] }),
        baseRead.readContract({ address: this.base.aToken!, abi: abi.erc20, functionName: "totalSupply" }),
      ]);
      return supply === 0n ? 0 : Number(((supply - cash) * 10_000n) / supply);
    } catch {
      return null;
    }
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

const stacks: Stack[] = STACKS.flatMap((m) => {
  const b = read(m.base) as BaseDep | null;
  const r = read(m.rc) as RcDep | null;
  return b && r && b.router !== "0x0000000000000000000000000000000000000000" ? [new Stack(m, b, r)] : [];
});

/** Index snapshot written at deploy time (scripts/build-vercel.mjs), so a cold serverless instance only
 *  scans the blocks since the build instead of backfilling from the deployment block. */
export const SNAPSHOT_FILE = "snapshot/mainnet.json";
const big = (_k: string, v: unknown) => (typeof v === "bigint" ? `${v}n` : v);
const unbig = (_k: string, v: unknown) => (typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v);
export function mainnetSnapshot() {
  const idx = Object.fromEntries(stacks.map((s) => [s.meta.id, { st: s.st, seen: [...s.seen] }]));
  return JSON.stringify({ idx, receipts: [...receipts], blockTs: [...blockTs] }, big);
}
function loadSnapshot() {
  const f = resolve(ROOT, SNAPSHOT_FILE);
  if (!existsSync(f)) return;
  const snap = JSON.parse(readFileSync(f, "utf8"), unbig) as {
    idx: Record<string, { st: State; seen: string[] }>;
    receipts: [string, { wei: bigint }][];
    blockTs: [number, number][];
  };
  for (const s of stacks) {
    const x = snap.idx[s.meta.id];
    if (x) {
      s.st = x.st;
      s.seen = new Set(x.seen);
    }
  }
  for (const [k, v] of snap.receipts) receipts.set(k, v);
  for (const [k, v] of snap.blockTs) blockTs.set(k, v);
}

export async function tickMainnet() {
  try {
    const [bl, rl] = await Promise.all([baseLogs.getBlockNumber(), rcClient.getBlockNumber()]);
    await Promise.all(stacks.map((s) => s.tick(bl, rl)));
  } catch (e) {
    console.warn("mainnet tracker:", (e as Error).message.split("\n")[0]);
  }
}

export function startMainnetTracker(everyMs = 20_000) {
  if (!stacks.length) return;
  const loop = () => void tickMainnet().finally(() => setTimeout(loop, everyMs));
  loop();
}

const receipts = new Map<string, { wei: bigint }>();
const blockTs = new Map<number, number>();
async function ts(block: number) {
  if (!blockTs.has(block)) blockTs.set(block, Number((await baseRead.getBlock({ blockNumber: BigInt(block) })).timestamp));
  return blockTs.get(block)!;
}
/** "18" (REACT) in the first deployment file, wei strings in the later ones. */
loadSnapshot();

const funding = (v?: string) => (v === undefined ? null : v.length > 12 ? Number(formatEther(BigInt(v))) : Number(v));

async function summarize(s: Stack) {
  const { st, base, rc, meta } = s;
  const [util, rcBalance, rcReserves, rcDebt] = await Promise.all([
    s.utilizationBps(),
    rcClient.getBalance({ address: rc.firstOutReactive }).catch(() => null),
    rcClient.readContract({ address: SYSTEM_CONTRACT, abi: abi.payable, functionName: "reserves", args: [rc.firstOutReactive] }).catch(() => null),
    rcClient.readContract({ address: SYSTEM_CONTRACT, abi: abi.payable, functionName: "debt", args: [rc.firstOutReactive] }).catch(() => null),
  ]);
  const loops = await Promise.all([...st.batches].sort((x, y) => y.block - x.block).slice(0, 25).map(async (b) => {
    try {
      if (!receipts.has(b.tx)) {
        const r = await baseRead.getTransactionReceipt({ hash: b.tx });
        receipts.set(b.tx, { wei: r.gasUsed * r.effectiveGasPrice });
      }
    } catch {
      /* retried next request */
    }
    const same = (x: { originTx: Hex }) => x.originTx.toLowerCase() === b.originTx.toLowerCase();
    const d = st.dispatched.find(same);
    const sk = st.skips.filter(same);
    const ex = st.attempts.filter((x) => same(x) && x.success && x.exited > 0n);
    const [o, c] = await Promise.all([ts(b.originBlock).catch(() => null), ts(b.block).catch(() => null)]);
    return {
      protocol: meta.id,
      originTx: b.originTx,
      originBlock: b.originBlock,
      refill: d ? d.amount.toString() : null,
      reactiveTx: d?.rcTx ?? null,
      callbackTx: b.tx,
      callbackBlock: b.block,
      latencyBlocksS: (b.block - b.originBlock) * BASE_BLOCK_S,
      latencyTsS: o !== null && c !== null ? c - o : null,
      outcome: ex.length ? `exited ${(Number(ex.reduce((a, x) => a + x.exited, 0n)) / 1e6).toFixed(6)} USDC` : sk.length ? `skipped: ${SKIP_REASONS[sk[0].reason] ?? sk[0].reason}` : "no attempt",
    };
  }));
  // Every real exit (not limited to the recent loops), so a protocol's exits never scroll out of view.
  const exits = st.batches.flatMap((b) => {
    const won = st.attempts.filter((x) => x.originTx.toLowerCase() === b.originTx.toLowerCase() && x.success && x.exited > 0n);
    return won.length ? [{ callbackTx: b.tx, block: b.block, amount: won.reduce((a, x) => a + x.exited, 0n).toString(), latencyBlocksS: (b.block - b.originBlock) * BASE_BLOCK_S }] : [];
  });
  const lat = st.batches.map((b) => (b.block - b.originBlock) * BASE_BLOCK_S);
  const skipReasons: Record<string, number> = {};
  for (const k of st.skips) skipReasons[SKIP_REASONS[k.reason] ?? `${k.reason}`] = (skipReasons[SKIP_REASONS[k.reason] ?? `${k.reason}`] ?? 0) + 1;
  const cbWei = st.batches.reduce((a, b) => a + (receipts.get(b.tx)?.wei ?? 0n), 0n);
  // Funds available to the contract: its own balance plus reserves deposited at the system contract.
  const rcBal = rcBalance === null || rcReserves === null ? null : rcBalance + rcReserves;
  const f = funding(rc.initialFunding) === null ? null : funding(rc.initialFunding)! + Number(rc.topUps ?? 0);
  return {
    id: meta.id,
    name: meta.name,
    market: meta.market,
    addresses: { reactive: rc.firstOutReactive, factory: base.factory, router: base.router, pool: base.pool, agents: st.agents.map((a) => a.agent) },
    utilizationBps: util,
    reactive: {
      eventsSeen: st.dispatched.length + st.noEligible,
      dispatched: st.dispatched.length,
      belowMinChunk: st.noEligible,
      balance: rcBal === null ? null : formatEther(rcBal),
      spent: rcBal === null || f === null ? null : (f - Number(formatEther(rcBal))).toFixed(4),
      debt: rcDebt === null ? null : formatEther(rcDebt),
    },
    callbacks: {
      delivered: st.batches.length,
      successfulExits: st.attempts.filter((x) => x.success && x.exited > 0n).length,
      skipped: st.skips.length,
      skipReasons,
      exitedUsdc: st.attempts.filter((x) => x.success).reduce((a, x) => a + x.exited, 0n).toString(),
      gasPaidEth: formatEther(cbWei),
      latencyBlocksS: lat.length ? { p50: percentile(lat, 50), p95: percentile(lat, 95), n: lat.length } : null,
    },
    exits,
    loops,
    latencies: lat,
  };
}

export async function mainnet() {
  if (!stacks.length) return { deployed: false as const };
  const per = await Promise.all(stacks.map(summarize));
  const lat = per.flatMap((p) => p.latencies);
  return {
    deployed: true as const,
    protocols: per.map(({ latencies: _l, ...p }) => p),
    totals: {
      loops: per.reduce((a, p) => a + p.callbacks.delivered, 0),
      eventsSeen: per.reduce((a, p) => a + p.reactive.eventsSeen, 0),
      exitedUsdc: per.reduce((a, p) => a + BigInt(p.callbacks.exitedUsdc), 0n).toString(),
      reactSpent: per.reduce((a, p) => a + Number(p.reactive.spent ?? 0), 0).toFixed(4),
      gasPaidEth: per.reduce((a, p) => a + Number(p.callbacks.gasPaidEth), 0).toFixed(8),
      latencyBlocksS: lat.length ? { p50: percentile(lat, 50), p95: percentile(lat, 95), n: lat.length } : null,
    },
    revenueUsdc: "0",
    loops: per.flatMap((p) => p.loops).sort((a, b) => b.callbackBlock - a.callbackBlock).slice(0, 30),
  };
}
