import { Fragment, useState } from "react";
import { maxUint256, parseUnits, type Address } from "viem";
import { useAccount, useWriteContract } from "wagmi";
import { ConnectButton } from "../components/Layout.tsx";
import { TxAction } from "../components/TxAction.tsx";
import { AgentActivity } from "../components/AgentActivity.tsx";
import { MainnetArm } from "../components/MainnetArm.tsx";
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
    ["threshold", `act at ≥ ${f.thresholdPct}% utilization`],
    ["amount", f.mode === "ALL" ? "everything available" : f.mode === "PERCENT" ? `${f.value}% of your aUSDC now` : `up to ${f.value} dUSDC in total`],
    ["min chunk", `${f.minChunk} dUSDC`],
    ["active", `${f.days} days`],
    ["cooldown", `${f.cooldownMin} min`],
  ];
}

export function Arm() {
  const [net, setNet] = useState<"testnet" | "mainnet">(() => (window.location.hash === "#mainnet" ? "mainnet" : "testnet"));
  const pick = (n: "testnet" | "mainnet") => {
    setNet(n);
    window.history.replaceState(null, "", n === "mainnet" ? "#mainnet" : "#testnet");
  };
  const switcher = (
    <div className="seg net-switch" role="tablist" aria-label="Network">
      <button className={net === "testnet" ? "on" : ""} onClick={() => pick("testnet")}>Testnet demo · free</button>
      <button className={net === "mainnet" ? "on" : ""} onClick={() => pick("mainnet")}>Mainnet · real money</button>
    </div>
  );
  if (net === "mainnet") {
    return (
      <>
        <p className="kicker">Arm FirstOut</p>
        <h1>Set up your exit once.</h1>
        {switcher}
        <MainnetArm />
      </>
    );
  }
  return <TestnetArm switcher={switcher} />;
}

function TestnetArm({ switcher }: { switcher: React.ReactNode }) {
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

  const header = (
    <>
      <p className="kicker">Arm FirstOut</p>
      <h1>Set up your exit once.</h1>
      {switcher}
      <div className="msg amber">
        <strong>Lenders only.</strong> FirstOut withdraws what you <em>supplied</em>. If your aTokens back a loan, the
        pool won't let them move. It's a race: FirstOut makes you as fast as a bot, but it can't create cash that isn't there.
      </div>
    </>
  );

  if (!isConnected) {
    return (
      <>
        {header}
        <p>Connect your Base Sepolia wallet to create your personal ExitAgent.</p>
        <ConnectButton size="big" />
      </>
    );
  }

  return (
    <>
      {header}
      <ol className="steps" aria-label="Progress">
        <li className={step > 1 ? "done" : step === 1 ? "active" : ""}>Create agent</li>
        <li className={step > 2 ? "done" : step === 2 ? "active" : ""}>Approve aUSDC</li>
        <li className={step === 3 ? "active" : ""}>Set rules</li>
      </ol>

      {step === 1 && (
        <section className="panel">
          <div className="panel-head"><h2>01 · Create your ExitAgent</h2></div>
          <div className="panel-body">
            <p style={{ marginTop: 0 }}>
              A small contract that belongs to you. It can only send money to <strong>your wallet</strong>, and it has no
              admin and no upgrade path. It starts with these rules, which you can change in step 3.
            </p>
            <dl className="kv" style={{ maxWidth: 520, marginBottom: 16 }}>
              {describeRules(DEFAULT_FORM).map(([k, v]) => (<Fragment key={k}><dt>{k}</dt><dd className="text">{v}</dd></Fragment>))}
            </dl>
            <TxAction
              label="Create my ExitAgent"
              variant="exit"
              sign={{ contract: "ExitAgentFactory", address: addresses.factory, fn: "createAgent", args: [["pool", short(addresses.pool)], ["asset", "dUSDC"], ["aToken", "daUSDC"], ...describeRules(DEFAULT_FORM)] }}
              send={() => writeContractAsync({ address: addresses.factory, abi: abi.factory, functionName: "createAgent", args: [addresses.pool, addresses.usdc, addresses.aToken, toRules(DEFAULT_FORM)] })}
              onDone={() => me.refetch()}
            />
          </div>
        </section>
      )}

      {step === 2 && agent && (
        <section className="panel">
          <div className="panel-head"><h2>02 · Approve your aUSDC</h2><span className="mono small">agent {short(agent)}</span></div>
          <div className="panel-body">
            <p style={{ marginTop: 0 }}>
              Your aUSDC stays in <strong>your wallet</strong> and keeps earning. This approval only lets <em>your</em> agent pull
              it at exit time and send it straight back to you as dUSDC. You can revoke it at any time.
            </p>
            <div className="field">
              <div className="row"><span className="name">Approval limit</span><span className="mono small muted">you hold {me.aUsdc === undefined ? "—" : fmtUsd(me.aUsdc)} daUSDC</span></div>
              <div className="inline">
                <div className="seg">
                  <button className={limitMode === "all" ? "on" : ""} onClick={() => setLimitMode("all")}>Unlimited</button>
                  <button className={limitMode === "custom" ? "on" : ""} onClick={() => setLimitMode("custom")}>Custom</button>
                </div>
                {limitMode === "custom" && <input type="number" min={1} value={limit} onChange={(e) => setLimit(Number(e.target.value))} aria-label="Limit in daUSDC" />}
              </div>
            </div>
            <div style={{ marginTop: 16 }}>
              <TxAction
                label="Approve"
                variant="exit"
                sign={{ contract: "DemoAToken", address: addresses.aToken, fn: "approve", args: [["spender", `${short(agent)} (your ExitAgent)`], ["amount", limitMode === "all" ? "unlimited" : `${limit} daUSDC`]] }}
                send={() => writeContractAsync({ address: addresses.aToken, abi: abi.erc20, functionName: "approve", args: [agent, limitMode === "all" ? maxUint256 : parseUnits(String(limit), 6)] })}
                onDone={() => me.refetch()}
              />
            </div>
          </div>
        </section>
      )}

      {step === 3 && agent && (
        <div className="cols">
          <section className="panel">
            <div className="panel-head"><h2>03 · Your rules</h2></div>
            <div className="panel-body">
              <div className="field">
                <div className="row"><span className="name">Utilization threshold</span><span className="num">{form.thresholdPct}%</span></div>
                <input type="range" min={50} max={100} step={1} value={form.thresholdPct} onChange={(e) => setForm({ ...form, thresholdPct: Number(e.target.value) })} aria-label="Utilization threshold" />
                <span className="hint">Act only while the pool is at least this full after the refill lands.</span>
              </div>
              <div className="field">
                <span className="name">Amount</span>
                <div className="inline">
                  <div className="seg">
                    {(["ALL", "PERCENT", "FIXED"] as const).map((m) => (
                      <button key={m} type="button" className={form.mode === m ? "on" : ""} onClick={() => setForm({ ...form, mode: m })}>
                        {m === "ALL" ? "All" : m === "PERCENT" ? "Percent" : "Fixed max"}
                      </button>
                    ))}
                  </div>
                  {form.mode !== "ALL" && (
                    <>
                      <input type="number" min={1} max={form.mode === "PERCENT" ? 100 : undefined} value={form.value} onChange={(e) => setForm({ ...form, value: Number(e.target.value) })} aria-label="Amount value" />
                      <span className="hint">{form.mode === "PERCENT" ? "% of your aUSDC now" : "dUSDC in total"}</span>
                    </>
                  )}
                </div>
              </div>
              <div className="field">
                <div className="row"><label htmlFor="mc">Minimum chunk</label><span className="hint">dUSDC</span></div>
                <input id="mc" type="number" min={0} value={form.minChunk} onChange={(e) => setForm({ ...form, minChunk: Number(e.target.value) })} />
                <span className="hint">Ignore refills smaller than this.</span>
              </div>
              <div className="field">
                <div className="row"><label htmlFor="days">Active for</label><span className="hint">days</span></div>
                <input id="days" type="number" min={1} max={365} value={form.days} onChange={(e) => setForm({ ...form, days: Number(e.target.value) })} />
              </div>
              <div className="field" style={{ borderBottom: 0 }}>
                <div className="row"><label htmlFor="cd">Cooldown</label><span className="hint">minutes</span></div>
                <input id="cd" type="number" min={0} value={form.cooldownMin} onChange={(e) => setForm({ ...form, cooldownMin: Number(e.target.value) })} />
              </div>
              <TxAction
                label="Save rules and arm"
                variant="exit"
                sign={{ contract: "ExitAgent", address: agent, fn: "setRules", args: describeRules(form) }}
                send={() => writeContractAsync({ address: agent, abi: abi.agent, functionName: "setRules", args: [toRules(form)] })}
                onDone={() => me.refetch()}
              />
            </div>
          </section>
          <AgentPanel agent={agent} me={me} expired={expired} />
        </div>
      )}
      {agent && <AgentActivity agent={agent} />}
    </>
  );
}

function AgentPanel({ agent, me, expired }: { agent: Address; me: ReturnType<typeof useMe>; expired: boolean }) {
  const { writeContractAsync } = useWriteContract();
  const r = me.rules;
  const status = me.armed === undefined ? "—" : !me.armed ? "Disarmed" : expired ? "Expired" : "Armed";
  return (
    <section className="panel">
      <div className="panel-head">
        <h2>Your agent</h2>
        <span className={`tag ${status === "Armed" ? "exit" : "amber"}`}>{status}</span>
      </div>
      <div className="panel-body">
        <dl className="kv">
          <dt>Address</dt><dd><a href={explorer.baseAddr(agent)} target="_blank" rel="noreferrer">{short(agent)} ↗</a></dd>
          {r && (
            <>
              <dt>Threshold</dt><dd>{r.utilizationThresholdBps / 100}%</dd>
              <dt>Amount</dt><dd>{r.amountMode === 0 ? "all" : r.amountMode === 1 ? `${Number(r.amountValue) / 100}%` : `≤ ${fmtUsd(r.amountValue)}`}</dd>
              <dt>Min chunk</dt><dd>{fmtUsd(r.minChunk)}</dd>
              <dt>Expires</dt><dd>{new Date(Number(r.expiry) * 1000).toLocaleDateString()}</dd>
            </>
          )}
          <dt>Approved</dt><dd>{me.allowance === undefined ? "—" : me.allowance > 10n ** 30n ? "unlimited" : fmtUsd(me.allowance)}</dd>
          <dt>Exitable now</dt><dd>{me.exitable === undefined ? "—" : fmtUsd(me.exitable)}</dd>
          <dt>Exited so far</dt><dd>{me.exitedTotal === undefined ? "—" : fmtUsd(me.exitedTotal)}</dd>
        </dl>
        <div className="inline" style={{ marginTop: 16, alignItems: "flex-start" }}>
          {me.armed ? (
            <TxAction label="Disarm" variant="alarm" sign={{ contract: "ExitAgent", address: agent, fn: "disarm", args: [] }} send={() => writeContractAsync({ address: agent, abi: abi.agent, functionName: "disarm" })} onDone={() => me.refetch()} />
          ) : (
            <TxAction label="Re-arm" variant="exit" disabled={expired} note={expired ? "Rules expired. Save new rules to re-arm." : undefined} sign={{ contract: "ExitAgent", address: agent, fn: "rearm", args: [] }} send={() => writeContractAsync({ address: agent, abi: abi.agent, functionName: "rearm" })} onDone={() => me.refetch()} />
          )}
          <TxAction label="Revoke approval" variant="plain" sign={{ contract: "DemoAToken", address: addresses.aToken, fn: "approve", args: [["spender", short(agent)], ["amount", "0"]] }} send={() => writeContractAsync({ address: addresses.aToken, abi: abi.erc20, functionName: "approve", args: [agent, 0n] })} onDone={() => me.refetch()} />
        </div>
      </div>
    </section>
  );
}
