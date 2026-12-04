// Arm FirstOut on MAINNET (Base 8453) for a real Aave V3, Compound V3 or Morpho Blue USDC position.
// Same contracts as the demo, wired to the real markets. Public addresses only; nothing secret here.
import { Fragment, useState } from "react";
import { maxUint256, parseAbi, parseUnits, type Address, type Hex } from "viem";
import { useAccount, useReadContracts, useWriteContract } from "wagmi";
import { base } from "wagmi/chains";
import aaveJson from "../../../deployments/base-mainnet.json";
import compoundJson from "../../../deployments/compound-base-mainnet.json";
import morphoJson from "../../../deployments/morpho-base-mainnet.json";
import { abi, AMOUNT_MODE, short, ZERO } from "../config.ts";
import { useApi } from "../hooks.ts";
import { ConnectButton } from "./Layout.tsx";
import { ProtocolLogo, type ProtocolId } from "./ProtocolLogo.tsx";
import { TxAction } from "./TxAction.tsx";

const USDC = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913" as Address;
const cometAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function isAllowed(address,address) view returns (bool)",
  "function allow(address,bool)",
]);
const morphoAbi = parseAbi([
  "function position(bytes32,address) view returns (uint256,uint128,uint128)",
  "function market(bytes32) view returns (uint128,uint128,uint128,uint128,uint128,uint128)",
  "function isAuthorized(address,address) view returns (bool)",
  "function setAuthorization(address,bool)",
]);

type Proto = {
  id: ProtocolId;
  name: string;
  market: string;
  app: string;
  pool: Address;
  factory: Address;
  /** What createAgent takes as its third argument (the position token / market contract). */
  positionToken: Address;
  marketId?: Hex;
  authVerb: string;
};
const PROTOS: Proto[] = [
  { id: "aave", name: "Aave V3", market: "USDC", app: "https://app.aave.com/reserve-overview/?underlyingAsset=0x833589fcd6edb6e08f4c7c32d4f71b54bda02913&marketName=proto_base_v3", pool: aaveJson.pool as Address, factory: aaveJson.factory as Address, positionToken: aaveJson.aToken as Address, authVerb: "Approve aUSDC" },
  { id: "compound", name: "Compound V3", market: "cUSDCv3", app: "https://app.compound.finance/?market=usdc-basemainnet", pool: compoundJson.pool as Address, factory: compoundJson.factory as Address, positionToken: compoundJson.pool as Address, authVerb: "Allow agent" },
  { id: "morpho", name: "Morpho Blue", market: "WETH / USDC", app: "https://app.morpho.org/base/market/0x8793cf302b8ffd655ab97bd1c695dbd967807e8367a65cb2f4edaf1380ba1bda", pool: morphoJson.pool as Address, factory: morphoJson.factory as Address, positionToken: morphoJson.pool as Address, marketId: morphoJson.market as Hex, authVerb: "Authorize agent" },
];

type Form = { thresholdPct: number; mode: "ALL" | "PERCENT" | "FIXED"; value: number; minChunk: number; days: number };
const DEFAULT: Form = { thresholdPct: 95, mode: "ALL", value: 50, minChunk: 100, days: 30 };
const toRules = (f: Form) => ({
  utilizationThresholdBps: Math.round(f.thresholdPct * 100),
  amountMode: AMOUNT_MODE[f.mode],
  amountValue: f.mode === "PERCENT" ? BigInt(Math.round(f.value * 100)) : f.mode === "FIXED" ? parseUnits(String(f.value), 6) : 0n,
  minChunk: parseUnits(String(f.minChunk), 6),
  expiry: BigInt(Math.floor(Date.now() / 1000) + Math.round(f.days * 86_400)),
  cooldown: 0,
});
const describe = (f: Form): [string, string][] => [
  ["threshold", `act at ≥ ${f.thresholdPct}% utilization`],
  ["amount", f.mode === "ALL" ? "everything available" : f.mode === "PERCENT" ? `${f.value}% of your position now` : `up to ${f.value} USDC in total`],
  ["min refill", `${f.minChunk} USDC`],
  ["active", `${f.days} days`],
];
const usd = (x?: bigint) => (x === undefined ? "—" : (Number(x) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 }));

type Funding = { deployed: boolean; protocols?: { id: ProtocolId; reactive: { balance: string | null } }[] };

export function MainnetArm() {
  const { address, isConnected } = useAccount();
  const [pid, setPid] = useState<ProtocolId>("aave");
  const p = PROTOS.find((x) => x.id === pid)!;
  const me = (address ?? ZERO) as Address;
  const funding = useApi<Funding>("/api/mainnet", 60_000);
  const react = funding.data?.protocols?.find((x) => x.id === pid)?.reactive.balance;

  return (
    <>
      <div className="msg alarm">
        <strong>Real money, unaudited code.</strong> On mainnet FirstOut acts on your real {p.name} position. The contracts are
        not audited: arm only an amount you can afford to lose. FirstOut can only ever pay your own wallet, and you can
        disarm or revoke at any time.
      </div>

      <div className="proto-pick" role="tablist" aria-label="Protocol">
        {PROTOS.map((x) => (
          <button key={x.id} role="tab" aria-selected={x.id === pid} className={x.id === pid ? "on" : ""} onClick={() => setPid(x.id)}>
            <ProtocolLogo id={x.id} size={26} />
            <span><strong>{x.name}</strong><span className="mono small muted"> · {x.market}</span></span>
          </button>
        ))}
      </div>

      {react !== undefined && react !== null && (
        <p className="small muted">
          Listening funds for {p.name}: <span className="mono">{Number(react).toFixed(2)} REACT</span> on Reactive mainnet.
          {Number(react) < 0.5 ? " Running low: agents only fire while the reactive contract is funded." : ""}
        </p>
      )}

      {!isConnected ? (
        <>
          <p>Connect a wallet on <strong>Base mainnet</strong> to arm FirstOut on {p.name}.</p>
          <ConnectButton size="big" network="mainnet" />
        </>
      ) : (
        <ProtocolFlow key={p.id} p={p} me={me} />
      )}
    </>
  );
}

function ProtocolFlow({ p, me }: { p: Proto; me: Address }) {
  const { writeContractAsync } = useWriteContract();
  const [form, setForm] = useState<Form>(DEFAULT);
  const c = { chainId: base.id } as const;

  const baseQ = useReadContracts({
    contracts: [
      { ...c, address: p.factory, abi: abi.factory, functionName: "agentOf", args: [me, p.pool, USDC] },
      { ...c, address: USDC, abi: abi.erc20, functionName: "balanceOf", args: [me] },
    ],
    query: { refetchInterval: 5_000 },
  });
  // Position, read the way each protocol defines it.
  const aaveQ = useReadContracts({
    contracts: [{ ...c, address: p.positionToken, abi: abi.erc20, functionName: "balanceOf", args: [me] }],
    query: { enabled: p.id === "aave", refetchInterval: 5_000 },
  });
  const cometQ = useReadContracts({
    contracts: [{ ...c, address: p.pool, abi: cometAbi, functionName: "balanceOf", args: [me] }],
    query: { enabled: p.id === "compound", refetchInterval: 5_000 },
  });
  const morphoQ = useReadContracts({
    contracts: [
      { ...c, address: p.pool, abi: morphoAbi, functionName: "position", args: [(p.marketId ?? ZERO) as Hex, me] },
      { ...c, address: p.pool, abi: morphoAbi, functionName: "market", args: [(p.marketId ?? ZERO) as Hex] },
    ],
    query: { enabled: p.id === "morpho", refetchInterval: 5_000 },
  });
  const agentRaw = baseQ.data?.[0]?.result as Address | undefined;
  const agent = agentRaw && agentRaw !== ZERO ? agentRaw : undefined;
  const wallet = baseQ.data?.[1]?.result as bigint | undefined;
  let position: bigint | undefined;
  if (p.id === "aave") position = aaveQ.data?.[0]?.result as bigint | undefined;
  else if (p.id === "compound") position = cometQ.data?.[0]?.result as bigint | undefined;
  else {
    const pos = morphoQ.data?.[0]?.result as readonly [bigint, bigint, bigint] | undefined;
    const m = morphoQ.data?.[1]?.result as readonly bigint[] | undefined;
    position = pos && m && m[1] > 0n ? (pos[0] * m[0]) / m[1] : undefined;
  }

  const a = (agent ?? ZERO) as Address;
  const agentQ = useReadContracts({
    contracts: [
      { ...c, address: a, abi: abi.agent, functionName: "armed" },
      { ...c, address: a, abi: abi.agent, functionName: "rules" },
      { ...c, address: a, abi: abi.agent, functionName: "exitedTotal" },
      { ...c, address: a, abi: abi.agent, functionName: "exitableAmount" },
      { ...c, address: a, abi: abi.agent, functionName: "utilizationBps" },
    ],
    query: { enabled: !!agent, refetchInterval: 5_000 },
  });
  const allowQ = useReadContracts({
    contracts: [{ ...c, address: p.positionToken, abi: abi.erc20, functionName: "allowance", args: [me, a] }],
    query: { enabled: !!agent && p.id === "aave", refetchInterval: 5_000 },
  });
  const cometAllowQ = useReadContracts({
    contracts: [{ ...c, address: p.pool, abi: cometAbi, functionName: "isAllowed", args: [me, a] }],
    query: { enabled: !!agent && p.id === "compound", refetchInterval: 5_000 },
  });
  const morphoAuthQ = useReadContracts({
    contracts: [{ ...c, address: p.pool, abi: morphoAbi, functionName: "isAuthorized", args: [me, a] }],
    query: { enabled: !!agent && p.id === "morpho", refetchInterval: 5_000 },
  });
  const r = agentQ.data;
  const armed = r?.[0]?.result as boolean | undefined;
  const rules = r?.[1]?.result as { utilizationThresholdBps: number; amountMode: number; amountValue: bigint; minChunk: bigint; expiry: bigint } | undefined;
  const exited = r?.[2]?.result as bigint | undefined;
  const exitable = r?.[3]?.result as bigint | undefined;
  const util = r?.[4]?.result as bigint | undefined;
  const authorized =
    p.id === "aave"
      ? ((allowQ.data?.[0]?.result as bigint | undefined) ?? 0n) > 0n
      : p.id === "compound"
        ? (cometAllowQ.data?.[0]?.result as boolean | undefined) === true
        : (morphoAuthQ.data?.[0]?.result as boolean | undefined) === true;
  const refetch = () => {
    for (const q of [baseQ, aaveQ, cometQ, morphoQ, agentQ, allowQ, cometAllowQ, morphoAuthQ]) q.refetch();
  };
  const step = !agent ? 1 : !authorized ? 2 : 3;

  const authorize = () =>
    p.id === "aave"
      ? writeContractAsync({ chainId: base.id, address: p.positionToken, abi: abi.erc20, functionName: "approve", args: [agent!, maxUint256] })
      : p.id === "compound"
        ? writeContractAsync({ chainId: base.id, address: p.pool, abi: cometAbi, functionName: "allow", args: [agent!, true] })
        : writeContractAsync({ chainId: base.id, address: p.pool, abi: morphoAbi, functionName: "setAuthorization", args: [agent!, true] });
  const revoke = () =>
    p.id === "aave"
      ? writeContractAsync({ chainId: base.id, address: p.positionToken, abi: abi.erc20, functionName: "approve", args: [agent!, 0n] })
      : p.id === "compound"
        ? writeContractAsync({ chainId: base.id, address: p.pool, abi: cometAbi, functionName: "allow", args: [agent!, false] })
        : writeContractAsync({ chainId: base.id, address: p.pool, abi: morphoAbi, functionName: "setAuthorization", args: [agent!, false] });
  const authSign = (on: boolean) =>
    p.id === "aave"
      ? { contract: "aUSDC", address: p.positionToken, fn: "approve", args: [["spender", `${short(agent)} (your agent)`], ["amount", on ? "unlimited" : "0"]] as [string, string][] }
      : p.id === "compound"
        ? { contract: "Comet (cUSDCv3)", address: p.pool, fn: "allow", args: [["manager", `${short(agent)} (your agent)`], ["allowed", String(on)]] as [string, string][] }
        : { contract: "Morpho Blue", address: p.pool, fn: "setAuthorization", args: [["authorized", `${short(agent)} (your agent)`], ["allowed", String(on)]] as [string, string][] };

  return (
    <>
      <div className="figures" style={{ margin: "16px 0 24px" }}>
        <div className="figure"><div className="v">{usd(position)}</div><div className="l">your {p.name} USDC position</div></div>
        <div className="figure"><div className="v">{usd(wallet)}</div><div className="l">USDC in your wallet</div></div>
        <div className="figure"><div className="v">{util === undefined ? "—" : `${(Number(util) / 100).toFixed(1)}%`}</div><div className="l">market utilization now</div></div>
        <div className="figure"><div className="v">{usd(exited)}</div><div className="l">exited by your agent</div></div>
      </div>

      {position === 0n && (
        <div className="msg amber">
          You have no USDC supplied to {p.name} yet. Supply on the{" "}
          <a href={p.app} target="_blank" rel="noreferrer">{p.name} app ↗</a> first, then come back. FirstOut never takes deposits itself.
        </div>
      )}

      {position !== undefined && position > 0n && parseUnits(String(form.minChunk), 6) > position && (
        <div className="msg amber">
          Your position is {usd(position)} USDC but the minimum refill is {form.minChunk} USDC. The agent never exits less than
          the minimum, so set it to {(Number(position) / 1e6 * 0.9).toFixed(2)} USDC or less below.
        </div>
      )}

      <ol className="steps" aria-label="Progress">
        <li className={step > 1 ? "done" : step === 1 ? "active" : ""}>Create agent</li>
        <li className={step > 2 ? "done" : step === 2 ? "active" : ""}>{p.authVerb}</li>
        <li className={step === 3 ? "active" : ""}>Armed</li>
      </ol>

      {step === 1 && (
        <section className="panel">
          <div className="panel-head"><h2>01 · Create your agent on {p.name}</h2></div>
          <div className="panel-body">
            <RulesFields form={form} setForm={setForm} />
            <TxAction
              network="mainnet"
              label={`Create my ${p.name} agent`}
              variant="exit"
              sign={{ contract: "ExitAgentFactory", address: p.factory, fn: "createAgent", args: [["market", `${p.name} ${p.market}`], ["asset", "USDC"], ...describe(form)] }}
              send={() => writeContractAsync({ chainId: base.id, address: p.factory, abi: abi.factory, functionName: "createAgent", args: [p.pool, USDC, p.positionToken, toRules(form)] })}
              onDone={refetch}
            />
          </div>
        </section>
      )}

      {step === 2 && agent && (
        <section className="panel">
          <div className="panel-head"><h2>02 · {p.authVerb}</h2><span className="mono small">agent {short(agent)}</span></div>
          <div className="panel-body">
            <p style={{ marginTop: 0 }}>
              Your position stays in {p.name} and keeps earning. This only lets <em>your</em> agent withdraw it at exit time,
              straight to your wallet. Revoke any time.
            </p>
            <TxAction network="mainnet" label={p.authVerb} variant="exit" sign={authSign(true)} send={authorize} onDone={refetch} />
          </div>
        </section>
      )}

      {step === 3 && agent && (
        <div className="cols">
          <section className="panel">
            <div className="panel-head"><h2>Your rules</h2></div>
            <div className="panel-body">
              <RulesFields form={form} setForm={setForm} />
              <TxAction
                network="mainnet"
                label="Save rules and arm"
                variant="exit"
                sign={{ contract: "ExitAgent", address: agent, fn: "setRules", args: describe(form) }}
                send={() => writeContractAsync({ chainId: base.id, address: agent, abi: abi.agent, functionName: "setRules", args: [toRules(form)] })}
                onDone={refetch}
              />
            </div>
          </section>
          <section className="panel">
            <div className="panel-head">
              <h2>Your {p.name} agent</h2>
              <span className={`tag ${armed ? "exit" : "amber"}`}>{armed === undefined ? "—" : armed ? "Armed" : "Disarmed"}</span>
            </div>
            <div className="panel-body">
              <dl className="kv">
                <dt>Address</dt><dd><a href={`https://basescan.org/address/${agent}`} target="_blank" rel="noreferrer">{short(agent)} ↗</a></dd>
                {rules && (
                  <>
                    <dt>Threshold</dt><dd>{rules.utilizationThresholdBps / 100}%</dd>
                    <dt>Amount</dt><dd>{rules.amountMode === 0 ? "all" : rules.amountMode === 1 ? `${Number(rules.amountValue) / 100}%` : `≤ ${usd(rules.amountValue)}`}</dd>
                    <dt>Min refill</dt><dd>{usd(rules.minChunk)} USDC</dd>
                    <dt>Expires</dt><dd>{new Date(Number(rules.expiry) * 1000).toLocaleDateString()}</dd>
                  </>
                )}
                <dt>Authorized</dt><dd>{authorized ? "yes" : "no"}</dd>
                <dt>Exitable now</dt><dd>{usd(exitable)} USDC</dd>
              </dl>
              <div className="inline" style={{ marginTop: 16, alignItems: "flex-start" }}>
                {armed ? (
                  <TxAction network="mainnet" label="Disarm" variant="alarm" sign={{ contract: "ExitAgent", address: agent, fn: "disarm", args: [] }} send={() => writeContractAsync({ chainId: base.id, address: agent, abi: abi.agent, functionName: "disarm" })} onDone={refetch} />
                ) : (
                  <TxAction network="mainnet" label="Re-arm" variant="exit" sign={{ contract: "ExitAgent", address: agent, fn: "rearm", args: [] }} send={() => writeContractAsync({ chainId: base.id, address: agent, abi: abi.agent, functionName: "rearm" })} onDone={refetch} />
                )}
                <TxAction network="mainnet" label="Revoke" variant="plain" sign={authSign(false)} send={revoke} onDone={refetch} />
              </div>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function RulesFields({ form, setForm }: { form: Form; setForm: (f: Form) => void }) {
  return (
    <div style={{ marginBottom: 12 }}>
      <div className="field">
        <div className="row"><span className="name">Utilization threshold</span><span className="num">{form.thresholdPct}%</span></div>
        <input type="range" min={80} max={100} step={1} value={form.thresholdPct} onChange={(e) => setForm({ ...form, thresholdPct: Number(e.target.value) })} aria-label="Utilization threshold" />
        <span className="hint">Act only while the market is at least this full. Real markets usually sit at 80–92%.</span>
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
            <input type="number" min={1} value={form.value} onChange={(e) => setForm({ ...form, value: Number(e.target.value) })} aria-label="Amount value" />
          )}
        </div>
      </div>
      <div className="field">
        <div className="row"><label htmlFor="mmc">Minimum refill</label><span className="hint">USDC</span></div>
        <input id="mmc" type="number" min={1} value={form.minChunk} onChange={(e) => setForm({ ...form, minChunk: Number(e.target.value) })} />
        <span className="hint">Ignore refills smaller than this. Higher means fewer callbacks.</span>
      </div>
      <div className="field" style={{ borderBottom: 0 }}>
        <div className="row"><label htmlFor="mdays">Active for</label><span className="hint">days</span></div>
        <input id="mdays" type="number" min={1} max={90} value={form.days} onChange={(e) => setForm({ ...form, days: Number(e.target.value) })} />
      </div>
      <dl className="kv" style={{ maxWidth: 520 }}>
        {describe(form).map(([k, v]) => (<Fragment key={k}><dt>{k}</dt><dd className="text">{v}</dd></Fragment>))}
      </dl>
    </div>
  );
}
