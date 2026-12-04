// Demo-borrower actions (DEMO_BORROWER role on DemoPool). All serialized through one mutex.
import { BaseError, ContractFunctionRevertedError, maxUint256, type Hex } from "viem";
import { abi } from "../../shared/abi.ts";
import { base, baseClient, requireBorrower } from "./chain.ts";
import { Mutex } from "./rateLimit.ts";

const mutex = new Mutex();
const me = () => requireBorrower().account.address;
export const MAX_REPAY = 5_000;

export type ActionResult = { action: string; txs: { label: string; hash: Hex; status: "success" | "reverted" }[]; note?: string };

async function wait(hash: Hex) {
  const r = await baseClient.waitForTransactionReceipt({ hash, pollingInterval: 250, timeout: 60_000 });
  return r.status;
}

async function pool<T>(fn: "availableLiquidity" | "totalDebt" | "utilizationBps"): Promise<T> {
  return baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: fn, args: [base.usdc] }) as Promise<T>;
}

async function ensureApproval() {
  const allowance = await baseClient.readContract({ address: base.usdc, abi: abi.erc20, functionName: "allowance", args: [me(), base.pool] });
  if (allowance < maxUint256 / 2n) {
    await wait(await requireBorrower().writeContract({ address: base.usdc, abi: abi.erc20, functionName: "approve", args: [base.pool, maxUint256] }));
  }
}

async function freezeInner(): Promise<ActionResult["txs"]> {
  const cash = await pool<bigint>("availableLiquidity");
  if (cash === 0n) return [];
  const hash = await requireBorrower().writeContract({ address: base.pool, abi: abi.pool, functionName: "borrow", args: [base.usdc, cash, 2n, 0, me()] });
  return [{ label: `borrow ${fmt(cash)} dUSDC (pool → 100% utilization)`, hash, status: await wait(hash) }];
}

export function freeze(): Promise<ActionResult> {
  return mutex.run(async () => {
    const txs = await freezeInner();
    return { action: "freeze", txs, note: txs.length ? undefined : "Pool already at 100% utilization." };
  });
}

/** Freeze first (so the refill lands in a frozen pool), then repay `amount` dUSDC. */
export function repay(amountUsd: number): Promise<ActionResult & { originTx?: Hex }> {
  return mutex.run(async () => {
    await ensureApproval();
    const txs = await freezeInner();
    const debt = await baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: "debtOf", args: [me()] });
    const amount = minBig(BigInt(Math.round(amountUsd * 1e6)), debt);
    if (amount === 0n) return { action: "repay", txs, note: "Nothing to repay (no demo debt). Press Freeze first." };
    const hash = await requireBorrower().writeContract({ address: base.pool, abi: abi.pool, functionName: "repay", args: [base.usdc, amount, 2n, me()] });
    txs.push({ label: `repay ${fmt(amount)} dUSDC (cash returns to the frozen pool)`, hash, status: await wait(hash) });
    return { action: "repay", txs, originTx: hash };
  });
}

/** Pool back to normal: repay all demo debt. */
export function reset(): Promise<ActionResult & { originTx?: Hex }> {
  return mutex.run(async () => {
    await ensureApproval();
    const debt = await baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: "debtOf", args: [me()] });
    if (debt === 0n) return { action: "reset", txs: [], note: "No demo debt: pool is already normal." };
    const hash = await requireBorrower().writeContract({ address: base.pool, abi: abi.pool, functionName: "repay", args: [base.usdc, debt, 2n, me()] });
    return { action: "reset", txs: [{ label: `repay all ${fmt(debt)} dUSDC`, hash, status: await wait(hash) }], originTx: hash };
  });
}

/**
 * Race mode: the refill lands, then after `delayMs` a manual lender (the demo server wallet, which also has
 * daUSDC supplied) tries a normal withdraw of the same amount. Whoever lands first gets the cash.
 * The racer's tx is sent with a fixed gas limit so a losing attempt is mined as a visible failed tx.
 */
export function race(amountUsd: number, delayMs: number): Promise<ActionResult & { originTx?: Hex; winner?: string }> {
  return mutex.run(async () => {
    await ensureApproval();
    const txs = await freezeInner();
    const debt = await baseClient.readContract({ address: base.pool, abi: abi.pool, functionName: "debtOf", args: [me()] });
    const amount = minBig(BigInt(Math.round(amountUsd * 1e6)), debt);
    if (amount === 0n) return { action: "race", txs, note: "Nothing to repay. Press Freeze first." };
    const repayHash = await requireBorrower().writeContract({ address: base.pool, abi: abi.pool, functionName: "repay", args: [base.usdc, amount, 2n, me()] });
    const repayStatus = await wait(repayHash);
    txs.push({ label: `repay ${fmt(amount)} dUSDC`, hash: repayHash, status: repayStatus });
    await new Promise((r) => setTimeout(r, delayMs));
    const racerHash = await requireBorrower().writeContract({
      address: base.pool,
      abi: abi.pool,
      functionName: "withdraw",
      args: [base.usdc, amount, me()],
      gas: 200_000n,
    });
    const racerStatus = await wait(racerHash);
    txs.push({ label: `manual withdraw ${fmt(amount)} dUSDC after ${delayMs} ms`, hash: racerHash, status: racerStatus });
    return {
      action: "race",
      txs,
      originTx: repayHash,
      winner: racerStatus === "success" ? "manual lender" : "FirstOut",
      note: racerStatus === "success"
        ? "The manual withdraw landed before FirstOut took the cash."
        : "The manual withdraw failed: FirstOut agents had already taken the cash.",
    };
  });
}

export function explainError(e: unknown): string {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) return revert.data?.errorName ?? revert.shortMessage;
    return e.shortMessage;
  }
  return e instanceof Error ? e.message.split("\n")[0] : String(e);
}

const fmt = (v: bigint) => (Number(v) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 });
const minBig = (a: bigint, b: bigint) => (a < b ? a : b);
