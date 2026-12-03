import { Fragment } from "react";
import { addresses, explorer, fmtUsd, short } from "../config.ts";
import { useApi } from "../hooks.ts";

type Stat = { n: number; p50: number; p95: number; max: number; min: number; mean: number };
type Run = {
  run: number;
  repayAmount: string;
  utilizationAfterRepayBps: number;
  origin: { tx: string };
  reactive: { tx: string } | null;
  callback: { tx: string; gasUsed: number } | null;
  exits: { owner?: string; agent: string; amount: string }[];
  latencyS: number | null;
  latencyBlocksS: number | null;
};
type EvidenceResp = {
  runs: Run[];
  summary: { delivered: number; total: number; timestamp: Stat; blocks: Stat; histogram: { from: number; to: number; count: number }[] } | null;
};

const CONTRACTS: [string, string, string][] = [
  ["DemoUSDC", "Base Sepolia", addresses.usdc],
  ["DemoPool · Aave V3 interface", "Base Sepolia", addresses.pool],
  ["DemoAToken (daUSDC)", "Base Sepolia", addresses.aToken],
  ["ExitAgentFactory", "Base Sepolia", addresses.factory],
  ["ExitAgent implementation", "Base Sepolia", addresses.agentImplementation],
  ["FirstOutRouter", "Base Sepolia", addresses.router],
  ["Reactive callback proxy", "Base Sepolia", addresses.callbackProxy],
  ["FirstOutReactive", "Reactive Lasna", addresses.reactive],
];

export function Evidence() {
  const q = useApi<EvidenceResp>("/api/evidence");
  const s = q.data?.summary;
  const maxCount = s ? Math.max(...s.histogram.map((b) => b.count)) : 1;
  const exited = q.data?.runs.flatMap((r) => r.exits).reduce((a, e) => a + Number(e.amount), 0) ?? 0;

  return (
    <>
      <p className="kicker">Evidence</p>
      <h1>Every number links to a transaction.</h1>
      <p className="lead">
        Live runs of freeze → repay → exit on Base Sepolia with Reactive Lasna in the middle, recorded by{" "}
        <code>scripts/live-loop.ts</code>. Latency is measured over the full loop, origin block to callback block.
      </p>
      {q.error && <div className="msg alarm">Couldn't load evidence: {(q.error as Error).message}</div>}

      {s && (
        <div className="figures">
          <div className="figure"><div className="v">{s.delivered}/{s.total}</div><div className="l">loops delivered</div></div>
          <div className="figure"><div className="v">{s.timestamp.p50}s · {s.timestamp.p95}s</div><div className="l">p50 · p95 by block timestamp</div></div>
          <div className="figure"><div className="v">{s.blocks.p50.toFixed(1)}s · {s.blocks.p95.toFixed(1)}s</div><div className="l">p50 · p95 by block count × 0.2 s</div></div>
          <div className="figure"><div className="v">{fmtUsd(exited, 0)}</div><div className="l">dUSDC exited to lenders</div></div>
        </div>
      )}

      <div className="cols" style={{ marginTop: 24 }}>
        {s && (
          <section className="panel">
            <div className="panel-head"><h2>Latency distribution</h2><span className="mono small muted">block count × 0.2 s</span></div>
            <div className="panel-body">
              <div className="histo">
                {s.histogram.map((b) => (
                  <div key={b.from} className="histo-row">
                    <span>{b.from.toFixed(1)}–{b.to.toFixed(1)}s</span>
                    <div className="histo-bar"><div style={{ width: `${(b.count / maxCount) * 100}%` }} /></div>
                    <span>{b.count}</span>
                  </div>
                ))}
              </div>
              <p className="small muted" style={{ marginBottom: 0 }}>
                Base Sepolia makes a block every 200 ms, but block timestamps are whole seconds, so both measures are shown.
              </p>
            </div>
          </section>
        )}
        <section className="panel">
          <div className="panel-head"><h2>Why it's non-custodial</h2></div>
          <div className="panel-body">
            <ul className="plain-list" style={{ marginTop: 0 }}>
              <li>Your aUSDC stays in your wallet. You approve only your own agent, and you can revoke at any time.</li>
              <li>An agent can only pay its <strong>owner</strong>, fixed when it's created. No admin, no upgrades.</li>
              <li>Only the Router can trigger an exit, and only through Reactive's callback proxy carrying our contract's identity.</li>
              <li>Exit = min(cash, balance, allowance, your rule). A rule that isn't met is skipped, never reverted.</li>
              <li>86 Foundry tests, fuzzing and invariants such as "value only to owner".</li>
            </ul>
          </div>
        </section>
      </div>

      <section className="section-rule">
        <h2>All runs</h2>
        <div className="table-wrap panel">
          <table className="data">
            <thead>
              <tr><th>#</th><th>Repay</th><th>Util. after</th><th>Origin · Base</th><th>React · Lasna</th><th>Callback · Base</th><th>Exited</th><th>Δts</th><th>Δblocks</th></tr>
            </thead>
            <tbody>
              {q.data?.runs.map((r) => (
                <tr key={r.run}>
                  <td>{r.run}</td>
                  <td>{fmtUsd(r.repayAmount)}</td>
                  <td>{(r.utilizationAfterRepayBps / 100).toFixed(1)}%</td>
                  <td><a href={explorer.baseTx(r.origin.tx)} target="_blank" rel="noreferrer">{short(r.origin.tx)}</a></td>
                  <td>{r.reactive ? <a href={explorer.lasnaTx(r.reactive.tx)} target="_blank" rel="noreferrer">{short(r.reactive.tx)}</a> : "—"}</td>
                  <td>{r.callback ? <a href={explorer.baseTx(r.callback.tx)} target="_blank" rel="noreferrer">{short(r.callback.tx)}</a> : "—"}</td>
                  <td>{r.exits.filter((e) => Number(e.amount) > 0).map((e) => `${fmtUsd(e.amount)} → ${short(e.owner)}`).join(", ") || "—"}</td>
                  <td>{r.latencyS ?? "—"}s</td>
                  <td>{r.latencyBlocksS ?? "—"}s</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="section-rule">
        <h2>Contracts</h2>
        <div className="panel">
          <dl className="kv" style={{ padding: "4px 16px" }}>
            {CONTRACTS.map(([name, chain, a]) => (
              <Fragment key={name}>
                <dt>{name} <span className="small">· {chain}</span></dt>
                <dd><a href={chain === "Reactive Lasna" ? explorer.lasnaAddr(a) : explorer.baseAddr(a)} target="_blank" rel="noreferrer">{short(a)} ↗</a></dd>
              </Fragment>
            ))}
          </dl>
        </div>
      </section>
    </>
  );
}

