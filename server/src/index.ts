// FirstOut demo server: the API (app.ts) + background indexers + the built web app, as one Node process.
// Usage: pnpm --filter @firstout/server start   (PORT=8787)
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { app } from "./app.ts";
import { ROOT } from "./chain.ts";
import { startCashInIndexer } from "./indexer.ts";
import { startAnalyticsIndexer } from "./analytics.ts";
import { startMainnetTracker } from "./mainnet.ts";

const PORT = Number(process.env.PORT ?? 8787);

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
