// FirstOut demo server: borrower actions (rate limited) + read-only indexer API + static web app.
// Usage: pnpm --filter @firstout/server start   (PORT=8787)
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono, type Context } from "hono";
import { formatEther, isHash, type Hex } from "viem";
import { abi, SYSTEM_CONTRACT } from "../../shared/abi.ts";
import { MAX_REPAY, explainError, freeze, race, repay, reset } from "./actions.ts";
import { ROOT, base, baseClient, borrower, lasnaClient, lasnaDeployment } from "./chain.ts";
import { agentActivity, evidence, poolStatus, recentCashIns, startCashInIndexer, trace } from "./indexer.ts";
import { RateLimiter } from "./rateLimit.ts";
import { analytics, startAnalyticsIndexer } from "./analytics.ts";
import { mainnet, startMainnetTracker } from "./mainnet.ts";

const PORT = Number(process.env.PORT ?? 8787);
const limiter = new RateLimiter(Number(process.env.RATE_LIMIT_MS ?? 20_000), Number(process.env.GLOBAL_COOLDOWN_MS ?? 5_000));
const recent: { originTx: Hex; action: string; at: number }[] = [];

const app = new Hono();

function clientIp(c: Context): string {
  const fwd = process.env.TRUST_PROXY === "1" ? c.req.header("x-forwarded-for")?.split(",")[0]?.trim() : undefined;
  return fwd || getConnInfo(c).remote.address || "unknown";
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
    baseClient.getBalance({ address: borrower.account.address }),
  ]);
  const ok = rcDebt === 0n && rDebt === 0n;
  return c.json(
    {
      ok,
      reactive: { debt: formatEther(rcDebt), reserves: formatEther(rcRes), balance: formatEther(rcBal) },
      router: { debt: formatEther(rDebt), reserves: formatEther(rRes) },
      demoBorrower: { address: borrower.account.address, baseEth: formatEther(borrowerEth) },
    },
    ok ? 200 : 503,
  );
});

// ------------------------------------------------------------------ static web app (built by web/)
const dist = resolve(ROOT, "web/dist");
if (existsSync(dist)) {
  app.use("/assets/*", serveStatic({ root: "web/dist" }));
  app.use("/*", serveStatic({ root: "web/dist" }));
  const index = readFileSync(resolve(dist, "index.html"), "utf8");
  app.get("*", (c) => c.html(index));
}

process.chdir(ROOT);
startCashInIndexer();
startAnalyticsIndexer();
startMainnetTracker();
serve({ fetch: app.fetch, port: PORT }, () => console.log(`FirstOut demo server on http://localhost:${PORT}`));
