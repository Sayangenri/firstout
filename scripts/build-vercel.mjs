// Builds a Vercel prebuilt deployment (Build Output API v3) in .vercel/output:
//   static/              the web app (web/dist)
//   functions/api.func/  the API (server/src/vercel.ts bundled into one file) + the public deployment files
// Deploy with:  node scripts/build-vercel.mjs && npx vercel deploy --prebuilt --prod
// No secrets are bundled: env vars (e.g. DEMO_BORROWER_PRIVATE_KEY) are read at runtime from Vercel's settings.
import { execSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "..");
const OUT = resolve(ROOT, ".vercel/output");
const FN = resolve(OUT, "functions/api.func");
const run = (cmd) => execSync(cmd, { cwd: ROOT, stdio: "inherit" });

run("pnpm --dir web build");
run("scripts/check-bundle.sh");

rmSync(OUT, { recursive: true, force: true });
mkdirSync(FN, { recursive: true });
cpSync(resolve(ROOT, "web/dist"), resolve(OUT, "static"), { recursive: true });

// esbuild ships with the server's tsx dependency.
const tsx = createRequire(resolve(ROOT, "server/package.json")).resolve("tsx/package.json");
const esbuild = createRequire(tsx)("esbuild");
await esbuild.build({
  entryPoints: [resolve(ROOT, "server/src/vercel.ts")],
  outfile: resolve(FN, "index.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  // The repo files (deployments/, evidence/) are copied next to the bundle; point the server at them
  // before any module reads them, and give CommonJS dependencies a require().
  banner: {
    js: [
      'import { createRequire as __cr } from "node:module";',
      "const require = __cr(import.meta.url);",
      "process.env.FIRSTOUT_ROOT ??= import.meta.dirname;",
    ].join("\n"),
  },
  logLevel: "info",
});
cpSync(resolve(ROOT, "deployments"), resolve(FN, "deployments"), { recursive: true });
cpSync(resolve(ROOT, "evidence"), resolve(FN, "evidence"), { recursive: true });
// Pre-index mainnet so cold instances don't backfill from the deployment block (30 s+).
run(`pnpm --dir server exec tsx ../scripts/mainnet-snapshot.ts "${resolve(FN, "snapshot/mainnet.json")}"`);

writeFileSync(
  resolve(FN, ".vc-config.json"),
  JSON.stringify(
    {
      runtime: "nodejs22.x",
      handler: "index.mjs",
      launcherType: "Nodejs",
      shouldAddHelpers: false,
      maxDuration: 60,
      environment: { TRUST_PROXY: "1" },
    },
    null,
    2,
  ),
);
writeFileSync(
  resolve(OUT, "config.json"),
  JSON.stringify(
    {
      version: 3,
      routes: [
        { src: "/assets/(.*)", headers: { "cache-control": "public, max-age=31536000, immutable" }, continue: true },
        { handle: "filesystem" },
        { src: "/api(/.*)?", dest: "/api" },
        { src: "/(.*)", dest: "/index.html" },
      ],
    },
    null,
    2,
  ),
);
console.log("Built .vercel/output");
