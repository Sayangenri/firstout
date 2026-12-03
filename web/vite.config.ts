import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// No secrets reach the browser: the app only imports public addresses (deployments/*.json) and ABIs (shared/).
// The demo borrower key lives in server/ and is never exposed (see scripts/check-bundle.sh).
export default defineConfig({
  plugins: [react()],
  envPrefix: "FIRSTOUT_PUBLIC_",
  server: {
    port: 5173,
    fs: { allow: [".."] },
    proxy: { "/api": "http://localhost:8787" },
  },
  build: { sourcemap: false, chunkSizeWarningLimit: 1500 },
});
