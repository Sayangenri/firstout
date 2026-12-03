import { useState } from "react";
import { maxUint256, parseUnits, type Address } from "viem";
import { useAccount, useWriteContract } from "wagmi";
import { ConnectButton } from "../components/Layout.tsx";
import { TxAction } from "../components/TxAction.tsx";
import { abi, addresses, AMOUNT_MODE, explorer, fmtUsd, short } from "../config.ts";
import { useMe } from "../hooks.ts";

type RulesForm = { thresholdPct: number; mode: "ALL" | "PERCENT" | "FIXED"; value: number; minChunk: number; days: number; cooldownMin: number };
const DEFAULT_FORM: RulesForm = { thresholdPct: 90, mode: "ALL", value: 50, minChunk: 1, days: 30, cooldownMin: 0 };

function toRules(f: RulesForm) {
  return {
    utilizationThresholdBps: Math.round(f.thresholdPct * 100),
    amountMode: AMOUNT_MODE[f.mode],
    amountValue: f.mode === "PERCENT" ? BigInt(Math.round(f.value * 100)) : f.mode === "FIXED" ? parseUnits(String(f.value), 6) : 0n,
    minChunk: parseUnits(String(f.minChunk), 6),
    expiry: BigInt(Math.floor(Date.now() / 1000) + Math.round(f.days * 86_400)),
    cooldown: Math.round(f.cooldownMin * 60),
  };
}

function describeRules(f: RulesForm): [string, string][] {
  return [
    ["utilization threshold", `${f.thresholdPct}% (act only while the pool is in crisis)`],
    ["amount", f.mode === "ALL" ? "everything available" : f.mode === "PERCENT" ? `${f.value}% of your current aUSDC` : `up to ${f.value} dUSDC in total`],
    ["minimum chunk", `${f.minChunk} dUSDC`],
    ["active for", `${f.days} days`],
    ["cooldown", `${f.cooldownMin} min between exits`],
  ];
}

export function Arm() {
  const { isConnected } = useAccount();
  const me = useMe();
  const { writeContractAsync } = useWriteContract();
  const [form, setForm] = useState<RulesForm>(DEFAULT_FORM);
  const [limitMode, setLimitMode] = useState<"all" | "custom">("all");
  const [limit, setLimit] = useState(1000);

  const agent = me.agent;
  const approved = (me.allowance ?? 0n) > 0n;
  const step = !agent ? 1 : !approved ? 2 : 3;
  const expired = me.rules ? Number(me.rules.expiry) * 1000 <= Date.now() : false;

  if (!isConnected) {
    return (
      <div className="page">
        <h1>Arm FirstOut</h1>
        <LendersOnly />
        <p>Connect your Base Sepolia wallet to create your personal ExitAgent.</p>
        <ConnectButton />
      </div>
    );
  }

  const rulesFields = (
    <div className="form">
      <label>
        Utilization threshold
        <span className="hint">Act only while the pool is at least this utilized after the refill lands.</span>
        <input type="range" min={50} max={100} step={1} value={form.thresholdPct} onChange={(e) => setForm({ ...form, thresholdPct: Number(e.target.value) })} />
        <span className="val">{form.thresholdPct}%</span>
      </label>
      <label>
        Amount
        <div className="seg">
          {(["ALL", "PERCENT", "FIXED"] as const).map((m) => (
            <button key={m} type="button" className={form.mode === m ? "on" : ""} onClick={() => setForm({ ...form, mode: m })}>
              {m === "ALL" ? "All" : m === "PERCENT" ? "% of position" : "Fixed max"}
            </button>
          ))}
        </div>
        {form.mode !== "ALL" && (
          <input type="number" min={1} max={form.mode === "PERCENT" ? 100 : undefined} value={form.value} onChange={(e) => setForm({ ...form, value: Number(e.target.value) })} />
        )}
        {form.mode !== "ALL" && <span className="hint">{form.mode === "PERCENT" ? "percent of your aUSDC now" : "dUSDC in total"}</span>}
      </label>
      <label>
        Minimum chunk (dUSDC)
        <span className="hint">Skip refills smaller than this (saves gas).</span>
        <input type="number" min={0} value={form.minChunk} onChange={(e) => setForm({ ...form, minChunk: Number(e.target.value) })} />
      </label>
      <label>
        Active for (days)
        <input type="number" min={1} max={365} value={form.days} onChange={(e) => setForm({ ...form, days: Number(e.target.value) })} />
      </label>
      <label>
        Cooldown (minutes)
        <input type="number" min={0} value={form.cooldownMin} onChange={(e) => setForm({ ...form, cooldownMin: Number(e.target.value) })} />
      </label>
    </div>
  );

  return (
    <div className="page">
      <h1>Arm FirstOut</h1>
      <LendersOnly />

      <ol className="steps">
        <li className={step > 1 ? "done" : step === 1 ? "active" : ""}>Create agent</li>
        <li className={step > 2 ? "done" : step === 2 ? "active" : ""}>Approve aUSDC</li>
        <li className={step === 3 ? "active" : ""}>Set rules</li>
      </ol>

      {step === 1 && (
        <div className="card">
          <h2>1 · Create your ExitAgent</h2>
          <p>
            A tiny contract that belongs to you. It can only ever send money to <strong>your wallet</strong>. It has no
            admin and can't be upgraded. It starts with the default rules below, which you can change in step 3.
          </p>
          <ul className="rules-list">{describeRules(DEFAULT_FORM).map(([k, v]) => <li key={k}><strong>{k}:</strong> {v}</li>)}</ul>
          <TxAction
            label="Create my ExitAgent"
            sign={{
              contract: "ExitAgentFactory",
              address: addresses.factory,
              fn: "createAgent",
              args: [["pool", short(addresses.pool)], ["asset", "dUSDC"], ["aToken", "daUSDC"], ...describeRules(DEFAULT_FORM)],
            }}
            send={() =>
              writeContractAsync({
                address: addresses.factory,
                abi: abi.factory,
                functionName: "createAgent",
                args: [addresses.pool, addresses.usdc, addresses.aToken, toRules(DEFAULT_FORM)],
              })
            }
            onDone={() => me.refetch()}
          />
        </div>
      )}

      {step === 2 && agent && (
        <div className="card">
          <h2>2 · Approve your aUSDC to your agent</h2>
          <p>
            Your aUSDC stays in <strong>your wallet</strong> and keeps earning. The approval only lets your own agent
            pull it at exit time and withdraw it straight back to you. You can revoke it at any time.
          </p>
          <div className="seg">
            <button className={limitMode === "all" ? "on" : ""} onClick={() => setLimitMode("all")}>Unlimited</button>
            <button className={limitMode === "custom" ? "on" : ""} onClick={() => setLimitMode("custom")}>Custom limit</button>
          </div>
          {limitMode === "custom" && (
            <label className="form">
              Limit (daUSDC)
              <input type="number" min={1} value={limit} onChange={(e) => setLimit(Number(e.target.value))} />
            </label>
          )}
          <p className="muted small">You hold {me.aUsdc === undefined ? "…" : fmtUsd(me.aUsdc)} daUSDC.</p>
          <TxAction
            label="Approve"
            sign={{
              contract: "DemoAToken (daUSDC)",
              address: addresses.aToken,
              fn: "approve",
              args: [["spender", `${short(agent)} (your ExitAgent)`], ["amount", limitMode === "all" ? "unlimited" : `${limit} daUSDC`]],
            }}
            send={() =>
              writeContractAsync({
                address: addresses.aToken,
                abi: abi.erc20,
                functionName: "approve",
                args: [agent, limitMode === "all" ? maxUint256 : parseUnits(String(limit), 6)],
              })
            }
            onDone={() => me.refetch()}
          />
        </div>
      )}

      {step === 3 && agent && (
        <div className="grid2">
          <div className="card">
            <h2>3 · Set your rules</h2>
            {rulesFields}
            <TxAction
              label="Save rules (re-arms)"
              sign={{ contract: "ExitAgent (yours)", address: agent, fn: "setRules", args: describeRules(form) }}
              send={() => writeContractAsync({ address: agent, abi: abi.agent, functionName: "setRules", args: [toRules(form)] })}
              onDone={() => me.refetch()}
            />
          </div>
          <AgentPanel agent={agent} me={me} expired={expired} />
        </div>
      )}
    </div>
  );
}

function LendersOnly() {
  return (
    <div className="notice">
      <strong>Lenders only.</strong> FirstOut withdraws <em>supplied</em> funds. If you borrow against your aTokens,
      the pool blocks moving them, so FirstOut can't help borrowers. It's a race: it doesn't create liquidity.
    </div>
  );
}

function AgentPanel({ agent, me, expired }: { agent: Address; me: ReturnType<typeof useMe>; expired: boolean }) {
  const { writeContractAsync } = useWriteContract();
  const r = me.rules;
  const status = me.armed === undefined ? "…" : !me.armed ? "Disarmed" : expired ? "Expired" : "Armed";
  return (
    <div className="card">
      <h2>Your agent</h2>
      <dl className="kv">
        <dt>Address</dt>
        <dd><a className="mono" href={explorer.baseAddr(agent)} target="_blank" rel="noreferrer">{short(agent)}</a></dd>
        <dt>Status</dt>
        <dd className={status === "Armed" ? "ok" : "warn-text"}>{status}</dd>
        {r && (
          <>
            <dt>Threshold</dt>
            <dd>{r.utilizationThresholdBps / 100}%</dd>
            <dt>Amount</dt>
            <dd>{r.amountMode === 0 ? "All" : r.amountMode === 1 ? `${Number(r.amountValue) / 100}%` : `up to ${fmtUsd(r.amountValue)} dUSDC`}</dd>
            <dt>Min chunk</dt>
            <dd>{fmtUsd(r.minChunk)} dUSDC</dd>
            <dt>Expires</dt>
            <dd>{new Date(Number(r.expiry) * 1000).toLocaleString()}</dd>
          </>
        )}
        <dt>Approved</dt>
        <dd>{me.allowance === undefined ? "…" : me.allowance > 10n ** 30n ? "Unlimited" : `${fmtUsd(me.allowance)} daUSDC`}</dd>
        <dt>Exitable right now</dt>
        <dd>{me.exitable === undefined ? "…" : `${fmtUsd(me.exitable)} dUSDC`}</dd>
        <dt>Exited so far</dt>
        <dd>{me.exitedTotal === undefined ? "…" : `${fmtUsd(me.exitedTotal)} dUSDC`}</dd>
      </dl>
      <div className="actions">
        {me.armed ? (
          <TxAction
            label="Disarm"
            variant="danger"
            sign={{ contract: "ExitAgent (yours)", address: agent, fn: "disarm", args: [] }}
            send={() => writeContractAsync({ address: agent, abi: abi.agent, functionName: "disarm" })}
            onDone={() => me.refetch()}
          />
        ) : (
          <TxAction
            label="Re-arm"
            disabled={expired}
            note={expired ? "Rules expired. Save new rules to re-arm." : undefined}
            sign={{ contract: "ExitAgent (yours)", address: agent, fn: "rearm", args: [] }}
            send={() => writeContractAsync({ address: agent, abi: abi.agent, functionName: "rearm" })}
            onDone={() => me.refetch()}
          />
        )}
        <TxAction
          label="Revoke approval"
          variant="default"
          sign={{ contract: "DemoAToken (daUSDC)", address: addresses.aToken, fn: "approve", args: [["spender", short(agent)], ["amount", "0"]] }}
          send={() => writeContractAsync({ address: addresses.aToken, abi: abi.erc20, functionName: "approve", args: [agent, 0n] })}
          onDone={() => me.refetch()}
        />
      </div>
    </div>
  );
}
