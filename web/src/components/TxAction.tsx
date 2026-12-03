// A write action that always shows exactly what the user will sign, then tracks the tx to completion.
import { useState, type ReactNode } from "react";
import { BaseError, ContractFunctionRevertedError, type Hex } from "viem";
import { useAccount, useConfig } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { baseSepolia } from "wagmi/chains";
import { explorer, short } from "../config.ts";

export type SignInfo = { contract: string; address: string; fn: string; args: [string, string][] };

type Status =
  | { kind: "idle" }
  | { kind: "wallet" }
  | { kind: "pending"; hash: Hex }
  | { kind: "done"; hash: Hex; ok: boolean }
  | { kind: "error"; message: string };

export function explain(e: unknown): string {
  if (e instanceof BaseError) {
    const r = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (r instanceof ContractFunctionRevertedError && r.data?.errorName) return `Reverted: ${r.data.errorName}`;
    if (/User (rejected|denied)/i.test(e.message)) return "You rejected the request in your wallet.";
    return e.shortMessage;
  }
  return e instanceof Error ? e.message.split("\n")[0] : String(e);
}

export function TxAction(props: {
  label: string;
  sign: SignInfo;
  send: () => Promise<Hex>;
  onDone?: (hash: Hex, ok: boolean) => void;
  disabled?: boolean;
  note?: ReactNode;
  variant?: "primary" | "danger" | "default";
}) {
  const config = useConfig();
  const { isConnected, chainId } = useAccount();
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const busy = status.kind === "wallet" || status.kind === "pending";
  const wrongChain = isConnected && chainId !== baseSepolia.id;

  async function run() {
    setStatus({ kind: "wallet" });
    try {
      const hash = await props.send();
      setStatus({ kind: "pending", hash });
      const r = await waitForTransactionReceipt(config, { hash });
      const ok = r.status === "success";
      setStatus({ kind: "done", hash, ok });
      props.onDone?.(hash, ok);
    } catch (e) {
      setStatus({ kind: "error", message: explain(e) });
    }
  }

  return (
    <div className="tx">
      <details className="sign" open={false}>
        <summary>
          You will sign: <code>{props.sign.contract}.{props.sign.fn}</code>
        </summary>
        <dl>
          <dt>Contract</dt>
          <dd>
            <a href={explorer.baseAddr(props.sign.address)} target="_blank" rel="noreferrer" className="mono">{short(props.sign.address)}</a> ({props.sign.contract}, Base Sepolia)
          </dd>
          {props.sign.args.map(([k, v]) => (
            <div key={k} className="row">
              <dt>{k}</dt>
              <dd className="mono">{v}</dd>
            </div>
          ))}
        </dl>
      </details>
      <button
        className={`btn ${props.variant ?? "primary"}`}
        disabled={!isConnected || wrongChain || busy || props.disabled}
        onClick={run}
      >
        {status.kind === "wallet" ? "Confirm in wallet…" : status.kind === "pending" ? "Waiting for Base…" : props.label}
      </button>
      {!isConnected && <span className="muted small">Connect a wallet first.</span>}
      {props.note && <div className="muted small">{props.note}</div>}
      {status.kind === "pending" && (
        <div className="small">Sent: <a href={explorer.baseTx(status.hash)} target="_blank" rel="noreferrer">{short(status.hash)}</a></div>
      )}
      {status.kind === "done" && (
        <div className={`small ${status.ok ? "ok" : "err"}`}>
          {status.ok ? "Confirmed" : "Failed on-chain"}: <a href={explorer.baseTx(status.hash)} target="_blank" rel="noreferrer">{short(status.hash)}</a>
        </div>
      )}
      {status.kind === "error" && <div className="small err">{status.message}</div>}
    </div>
  );
}
