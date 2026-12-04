// FirstOut API: borrower actions (rate limited) + read-only indexer API. Served by index.ts (Node) and by
// the Vercel function (scripts/build-vercel.mjs).
import { getConnInfo } from "@hono/node-server/conninfo";
import { Hono, type Context } from "hono";
import { formatEther, isHash, type Hex } from "viem";
import { abi, SYSTEM_CONTRACT } from "../../shared/abi.ts";
import { MAX_REPAY, explainError, freeze, race, repay, reset } from "./actions.ts";
import { base, baseClient, borrower, lasnaClient, lasnaDeployment } from "./chain.ts";
import { agentActivity, evidence, poolStatus, recentCashIns, trace } from "./indexer.ts";
import { RateLimiter } from "./rateLimit.ts";
import { analytics } from "./analytics.ts";
import { mainnet } from "./mainnet.ts";

const limiter = new RateLimiter(Number(process.env.RATE_LIMIT_MS ?? 20_000), Number(process.env.GLOBAL_COOLDOWN_MS ?? 5_000));
const recent: { originTx: Hex; action: string; at: number }[] = [];

export const app = new Hono();

function clientIp(c: Context): string {
  const fwd = process.env.TRUST_PROXY === "1" ? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() : undefined;
  if (fwd) return fwd;
  try {
    return getConnInfo(c).remote.address || "unknown";
  } catch {
    return "unknown";
  }
}

async function guarded(c: Context, run: () => Promise<{ originTx?: Hex; action: string }>) {
  const d = limiter.check(clientIp(c));
  if (!d.ok) {
    c.header("Retry-After", String(d.retryAfterS));
    return c.json({ error: d.reason === "ip" ? `One demo action per 20 s per visitor. Try again in ${d.retryAfterS} s.` : `Another visitor just ran an action. Try again in ${d.retryAfterS} s.`, retryAfterS: d.retryAfterS }, 429);
  }
  try {
    const result = await run();
    if (result.originTx) {
      recent.unshift({ originTx: result.originTx, action: result.action, at: Date.now() });
      recent.length = Math.min(recent.length, 20);
    }
    return c.json(result);
  } catch (e) {
    return c.json({ error: explainError(e) }, 500);
  }
}

function parseAmount(c: Context): number | null {
  const v = Number(c.req.query("amount") ?? "500");
  return Number.isFinite(v) && v >= 1 && v <= MAX_REPAY ? v : null;
}

// ------------------------------------------------------------------ demo actions (borrower key, server-side)
app.post("/api/freeze", (c) => guarded(c, freeze));
app.post("/api/repay", (c) => {
  const amount = parseAmount(c);
  if (amount === null) return c.json({ error: `amount must be between 1 and ${MAX_REPAY} dUSDC` }, 400);
  return guarded(c, () => repay(amount));
});
app.post("/api/race", (c) => {
  const amount = parseAmount(c);
  if (amount === null) return c.json({ error: `amount must be between 1 and ${MAX_REPAY} dUSDC` }, 400);
  const delay = Math.min(Math.max(Number(c.req.query("delayMs") ?? "3000"), 0), 15_000);
  return guarded(c, () => race(amount, delay));
});
app.post("/api/reset", (c) => guarded(c, reset));

// ------------------------------------------------------------------ read-only
app.get("/api/pool", async (c) => c.json(await poolStatus()));
app.get("/api/trace/:tx", async (c) => {
  const tx = c.req.param("tx");
  if (!isHash(tx)) return c.json({ error: "bad tx hash" }, 400);
  try {
    return c.json(await trace(tx as Hex));
  } catch (e) {
    return c.json({ error: explainError(e) }, 502);
  }
});
app.get("/api/recent", (c) => c.json(recent));
app.get("/api/cash-ins", (c) => c.json(recentCashIns(30)));
app.get("/api/mainnet", async (c) => {
  try {
    return c.json(await mainnet());
  } catch (e) {
    return c.json({ error: explainError(e) }, 502);
  }
});

app.get("/api/analytics", async (c) => {
  try {
    return c.json(await analytics());
  } catch (e) {
    return c.json({ error: explainError(e) }, 502);
  }
});
app.get("/api/agent/:agent/activity", async (c) => {
  const agent = c.req.param("agent");
  if (!/^0x[0-9a-fA-F]{40}$/.test(agent)) return c.json({ error: "bad agent address" }, 400);
  try {
    return c.json(await agentActivity(agent as Hex, Math.min(Number(c.req.query("limit") ?? "12"), 30)));
  } catch (e) {
    return c.json({ error: explainError(e) }, 502);
  }
});
app.get("/api/evidence", (c) => c.json(evidence()));
app.get("/api/health", async (c) => {
  const [rcDebt, rcRes, rcBal, rDebt, rRes, borrowerEth] = await Promise.all([
    lasnaClient.readContract({ address: SYSTEM_CONTRACT, abi: abi.payable, functionName: "debt", args: [lasnaDeployment.firstOutReactive] }),
    lasnaClient.readContract({ address: SYSTEM_CONTRACT, abi: abi.payable, functionName: "reserves", args: [lasnaDeployment.firstOutReactive] }),
    lasnaClient.getBalance({ address: lasnaDeployment.firstOutReactive }),
    baseClient.readContract({ address: base.callbackProxy, abi: abi.payable, functionName: "debt", args: [base.router] }),
    baseClient.readContract({ address: base.callbackProxy, abi: abi.payable, functionName: "reserves", args: [base.router] }),
    borrower ? baseClient.getBalance({ address: borrower.account.address }) : Promise.resolve(null),
  ]);
  const ok = rcDebt === 0n && rDebt === 0n;
  return c.json(
    {
      ok,
      reactive: { debt: formatEther(rcDebt), reserves: formatEther(rcRes), balance: formatEther(rcBal) },
      router: { debt: formatEther(rDebt), reserves: formatEther(rRes) },
      demoBorrower: borrower && borrowerEth !== null ? { address: borrower.account.address, baseEth: formatEther(borrowerEth) } : null,
    },
    ok ? 200 : 503,
  );
});
