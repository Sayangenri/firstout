// Vercel function entry. Serverless instances don't keep background loops alive between requests, so each
// indexer is refreshed on demand instead: a request to a route that reads indexed data first runs one
// indexer pass if the last one is older than that indexer's interval. The first pass on a cold instance
// backfills from the deployment block; later passes only scan the newest blocks.
import { getRequestListener } from "@hono/node-server";
import { Hono, type MiddlewareHandler } from "hono";
import { app } from "./app.ts";
import { tickAnalytics } from "./analytics.ts";
import { tickCashIns } from "./indexer.ts";
import { tickMainnet } from "./mainnet.ts";

function fresh(tick: () => Promise<void>, maxAgeMs: number): MiddlewareHandler {
  let doneAt = 0;
  let running: Promise<void> | null = null;
  return async (_c, next) => {
    if (Date.now() - doneAt > maxAgeMs) {
      running ??= tick().finally(() => {
        doneAt = Date.now();
        running = null;
      });
      await running;
    }
    await next();
  };
}

const root = new Hono();
root.use("/api/cash-ins", fresh(tickCashIns, 4_000));
root.use("/api/analytics", fresh(tickAnalytics, 5_000));
root.use("/api/mainnet", fresh(tickMainnet, 20_000));
root.route("/", app);

export default getRequestListener(root.fetch);
