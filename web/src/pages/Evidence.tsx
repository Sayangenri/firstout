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
  ["DemoPool (Aave V3 interface)", "Base Sepolia", addresses.pool],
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
    <div className="page">
      <h1>Evidence</h1>
      <p className="lead">
        Every number here comes from real transactions on Base Sepolia and Reactive Lasna, made by{" "}
        <code>scripts/live-loop.ts</code>. Each run is a freeze, then a repay, then a FirstOut exit.
      </p>
      {q.error && <div className="notice err">Couldn't load evidence: {(q.error as Error).message}</div>}

      {s && (
        <div className="stats">
          <div className="stat"><div className="v">{s.delivered}/{s.total}</div><div className="l">loops delivered</div></div>
          <div className="stat"><div className="v">{s.timestamp.p50} s</div><div className="l">p50 latency (block timestamps)</div></div>
          <div className="stat"><div className="v">{s.timestamp.p95} s</div><div className="l">p95 latency (block timestamps)</div></div>
          <div className="stat"><div className="v">{s.blocks.p50.toFixed(1)} s</div><div className="l">p50 by block count × 0.2 s</div></div>
          <div className="stat"><div className="v">{fmtUsd(exited, 0)}</div><div className="l">dUSDC exited to lenders</div></div>
        </div>
      )}

      {s && (
        <div className="card">
          <h3>Latency histogram (origin → callback, block count × 0.2 s)</h3>
          <div className="hist">
            {s.histogram.map((b) => (
              <div key={b.from} className="bar-row">
                <span className="mono small">{b.from.toFixed(1)}–{b.to.toFixed(1)} s</span>
                <div className="bar"><div style={{ width: `${(b.count / maxCount) * 100}%` }} /></div>
                <span className="small">{b.count}</span>
              </div>
            ))}
          </div>
          <p className="muted small">
            Base block timestamps are whole seconds even though Base Sepolia makes a block every 200 ms. So we report
            both the timestamp difference and the block distance × 0.2 s.
          </p>
        </div>
      )}

      <div className="card table-wrap">
        <h3>All runs</h3>
        <table>
          <thead>
            <tr>
              <th>#</th><th>Repay</th><th>Util. after</th><th>Origin (Base)</th><th>Reactive (Lasna)</th><th>Callback (Base)</th><th>Exited</th><th>Δts</th><th>Δblocks</th>
            </tr>
          </thead>
          <tbody>
            {q.data?.runs.map((r) => (
              <tr key={r.run}>
                <td>{r.run}</td>
                <td>{fmtUsd(r.repayAmount)}</td>
                <td>{(r.utilizationAfterRepayBps / 100).toFixed(1)}%</td>
                <td><a className="mono" href={explorer.baseTx(r.origin.tx)} target="_blank" rel="noreferrer">{short(r.origin.tx)}</a></td>
                <td>{r.reactive ? <a className="mono" href={explorer.lasnaTx(r.reactive.tx)} target="_blank" rel="noreferrer">{short(r.reactive.tx)}</a> : "—"}</td>
                <td>{r.callback ? <a className="mono" href={explorer.baseTx(r.callback.tx)} target="_blank" rel="noreferrer">{short(r.callback.tx)}</a> : "—"}</td>
                <td>{r.exits.filter((e) => Number(e.amount) > 0).map((e) => `${fmtUsd(e.amount)} → ${short(e.owner)}`).join(", ") || "—"}</td>
                <td>{r.latencyS ?? "—"} s</td>
                <td>{r.latencyBlocksS ?? "—"} s</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="grid2">
        <div className="card">
          <h3>Contracts</h3>
          <ul className="addr-list">
            {CONTRACTS.map(([name, chain, a]) => (
              <li key={name}>
                <span>{name} <span className="muted small">· {chain}</span></span>
                <a className="mono" href={chain === "Reactive Lasna" ? explorer.lasnaAddr(a) : explorer.baseAddr(a)} target="_blank" rel="noreferrer">{short(a)} ↗</a>
              </li>
            ))}
          </ul>
        </div>
        <div className="card">
          <h3>How it's non-custodial</h3>
          <ul>
            <li>Your aUSDC stays in <strong>your wallet</strong>. You only approve your own agent, and you can revoke at any time.</li>
            <li>An ExitAgent can only ever send value to its <strong>owner</strong>, which is fixed when it's created. There's no admin and no upgrade.</li>
            <li>Only the FirstOutRouter can call <code>exit()</code>. The Router only accepts the Reactive callback proxy carrying <em>our</em> Reactive contract's identity.</li>
            <li>The amount is the smallest of: available cash, your balance, your allowance, and your rule limit. If a rule isn't met, the agent skips (no revert).</li>
            <li>Disarm at any time. Rules expire automatically.</li>
            <li>Tested with 86 Foundry tests, fuzzing and invariants ("value only to owner", "agent holds nothing").</li>
          </ul>
        </div>
      </div>
    </div>
  );
}
