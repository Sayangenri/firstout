// A write action that always shows exactly what the user will sign, then tracks the tx to completion.
import { useState, type ReactNode } from "react";
import { BaseError, ContractFunctionRevertedError, type Hex } from "viem";
import { useAccount, useConfig, useSwitchChain } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { base, baseSepolia } from "wagmi/chains";
import { short } from "../config.ts";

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
    if (/User (rejected|denied)/i.test(e.message)) return "Rejected in your wallet.";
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
  variant?: "exit" | "alarm" | "dark" | "plain";
  /** Which chain this transaction is for. Defaults to the Base Sepolia demo. */
  network?: "testnet" | "mainnet";
}) {
  const config = useConfig();
  const { isConnected, chainId } = useAccount();
  const { switchChain } = useSwitchChain();
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const busy = status.kind === "wallet" || status.kind === "pending";
  const target = props.network === "mainnet" ? base : baseSepolia;
  const wrongChain = isConnected && chainId !== target.id;
  const scan = props.network === "mainnet" ? "https://basescan.org" : "https://sepolia.basescan.org";
  const txUrl = (h: string) => `${scan}/tx/${h}`;

  async function run() {
    setStatus({ kind: "wallet" });
    try {
      const hash = await props.send();
      setStatus({ kind: "pending", hash });
      const r = await waitForTransactionReceipt(config, { hash, chainId: target.id });
      const ok = r.status === "success";
      setStatus({ kind: "done", hash, ok });
      props.onDone?.(hash, ok);
    } catch (e) {
      setStatus({ kind: "error", message: explain(e) });
    }
  }

  return (
    <div className="tx">
      <details className="receipt">
        <summary>
          <span>
            <span className="lbl">YOU SIGN </span>
            {props.sign.contract}.{props.sign.fn}()
          </span>
        </summary>
        <table>
          <tbody>
            <tr>
              <td>contract</td>
              <td>
                <a href={`${scan}/address/${props.sign.address}`} target="_blank" rel="noreferrer">{short(props.sign.address)}</a> · {target.name}
              </td>
            </tr>
            {props.sign.args.map(([k, v]) => (
              <tr key={k}>
                <td>{k}</td>
                <td>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
      <button className={`btn ${props.variant ?? "dark"}`} disabled={!isConnected || wrongChain || busy || props.disabled} onClick={run}>
        {status.kind === "wallet" ? "Confirm in wallet…" : status.kind === "pending" ? "Waiting for Base…" : props.label}
      </button>
      {!isConnected && <span className="small muted">Connect a wallet first.</span>}
      {wrongChain && (
        <button className="btn alarm" onClick={() => switchChain({ chainId: target.id })}>Switch to {target.name}</button>
      )}
      {props.note && <span className="small muted">{props.note}</span>}
      {status.kind === "pending" && (
        <span className="tx-status">SENT <a href={txUrl(status.hash)} target="_blank" rel="noreferrer">{short(status.hash)}</a></span>
      )}
      {status.kind === "done" && (
        <span className={`tx-status ${status.ok ? "t-exit" : "t-alarm"}`}>
          {status.ok ? "CONFIRMED" : "FAILED ON-CHAIN"} <a href={txUrl(status.hash)} target="_blank" rel="noreferrer">{short(status.hash)}</a>
        </span>
      )}
      {status.kind === "error" && <span className="tx-status t-alarm">{status.message}</span>}
    </div>
  );
}
