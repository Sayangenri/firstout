// Public configuration only (addresses + ABIs). No secrets in the browser bundle.
import baseJson from "../../deployments/base-sepolia.json";
import lasnaJson from "../../deployments/lasna.json";
import type { Address } from "viem";

export { abi, explorer, AMOUNT_MODE, SKIP_REASONS } from "../../shared/abi.ts";

export const addresses = {
  usdc: baseJson.usdc as Address,
  pool: baseJson.pool as Address,
  aToken: baseJson.aToken as Address,
  factory: baseJson.factory as Address,
  agentImplementation: baseJson.exitAgentImplementation as Address,
  router: baseJson.router as Address,
  callbackProxy: baseJson.callbackProxy as Address,
  demoBorrower: baseJson.demoBorrower as Address,
  reactive: lasnaJson.firstOutReactive as Address,
};

export const ZERO = "0x0000000000000000000000000000000000000000";
export const fmtUsd = (raw: bigint | string | number, digits = 2) =>
  (Number(raw) / 1e6).toLocaleString("en-US", { maximumFractionDigits: digits });
export const short = (h?: string) => (h ? `${h.slice(0, 6)}…${h.slice(-4)}` : "");
