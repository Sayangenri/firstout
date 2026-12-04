import { useApi } from "../hooks.ts";
import { short } from "../config.ts";
import { ProtocolLogo, type ProtocolId } from "./ProtocolLogo.tsx";

type Loop = {
  protocol: ProtocolId;
  originTx: string;
  originBlock: number;
  refill: string | null;
  reactiveTx: string | null;
  callbackTx: string;
  callbackBlock: number;
  latencyBlocksS: number;
  latencyTsS: number | null;
  outcome: string;
};
type Proto = {
  id: ProtocolId;
  name: string;
  market: string;
  addresses: { reactive: string; factory: string; router: string; pool: string; agents: string[] };
  utilizationBps: number | null;
  reactive: { eventsSeen: number; dispatched: number; belowMinChunk: number; balance: string | null; spent: string | null; debt: string | null };
  callbacks: { delivered: number; successfulExits: number; skipped: number; skipReasons: Record<string, number>; exitedUsdc: string; gasPaidEth: string; latencyBlocksS: { p50: number; p95: number; n: number } | null };
};
type Resp =
  | { deployed: false }
  | {
      deployed: true;
      protocols: Proto[];
      totals: { loops: number; eventsSeen: number; exitedUsdc: string; reactSpent: string; gasPaidEth: string; latencyBlocksS: { p50: number; p95: number; n: number } | null };
      revenueUsdc: string;
      loops: Loop[];
    };

const basescan = (p: string) => `https://basescan.org/${p}`;
const reactscan = (p: string) => `https://reactscan.net/${p}`;
const usdc = (raw: string) => (Number(raw) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 });

function ProtoCard({ p }: { p: Proto }) {
  const left = p.reactive.balance === null ? null : Number(p.reactive.balance);
  return (
    <div className="panel proto-card">
      <div className="panel-head">
        <h3 className="proto-title"><ProtocolLogo id={p.id} size={26} /> {p.name}</h3>
        <span className="mono small muted">{p.market}</span>
      </div>
      <div className="panel-body">
        <dl className="kv">
          <dt>Utilization now</dt><dd>{p.utilizationBps === null ? "—" : `${(p.utilizationBps / 100).toFixed(1)}%`}</dd>
          <dt>Full loops</dt><dd>{p.callbacks.delivered}</dd>
          <dt>Median latency</dt><dd>{p.callbacks.latencyBlocksS ? `${p.callbacks.latencyBlocksS.p50.toFixed(1)} s` : "—"}</dd>
          <dt>Events seen</dt><dd>{p.reactive.eventsSeen}</dd>
          <dt>Agent decisions</dt><dd>{Object.entries(p.callbacks.skipReasons).map(([k, v]) => `${v} × ${k}`).join(", ") || "—"}</dd>
          <dt>Exited</dt><dd>{usdc(p.callbacks.exitedUsdc)} USDC</dd>
          <dt>REACT left</dt>
          <dd className="text">
            {left === null ? "—" : left < 0.05 || p.reactive.debt !== "0" ? <span className="tag alarm">{left.toFixed(3)} · out of funds</span> : <span className="tag exit">{left.toFixed(3)}</span>}
          </dd>
          <dt>Contracts</dt>
          <dd className="text">
            <a href={reactscan(`address/${p.addresses.reactive}`)} target="_blank" rel="noreferrer">reactive ↗</a>{" · "}
            <a href={basescan(`address/${p.addresses.router}`)} target="_blank" rel="noreferrer">router ↗</a>{" · "}
            <a href={basescan(`address/${p.addresses.pool}`)} target="_blank" rel="noreferrer">market ↗</a>
          </dd>
        </dl>
      </div>
    </div>
  );
}

/** Live mainnet panel: FirstOut on real lending markets on Base, each watched from Reactive mainnet. */
export function Mainnet() {
  const q = useApi<Resp>("/api/mainnet", 20_000);
  const d = q.data;
  return (
    <section className="section-rule">
      <h2>Mainnet · real lending markets on Base</h2>
      <p className="lead" style={{ marginTop: 0 }}>
        The same contracts, watching the <strong>real Aave V3, Compound V3 and Morpho Blue USDC markets on Base</strong> from{" "}
        <strong>Reactive mainnet</strong>. Each listening agent has a 99% threshold, so every big refill runs the full loop and the agent correctly declines. Each one has also made a real exit with a 1 USDC test position.
        The testnet demo numbers on the rest of this page are unchanged.
      </p>
      {q.error && <div className="msg alarm">Couldn't load mainnet data: {(q.error as Error).message}</div>}
      {!d && !q.error && <p className="muted">Reading Base and Reactive mainnet…</p>}
      {d && !d.deployed && <p className="muted">Not deployed.</p>}
      {d && d.deployed && (
        <>
          <div className="figures">
            <div className="figure"><div className="v">{d.protocols.length}</div><div className="l">lending protocols live on mainnet</div></div>
            <div className="figure"><div className="v">{d.totals.loops}</div><div className="l">full mainnet loops (event → Reactive → callback)</div></div>
            <div className="figure"><div className="v">{d.totals.latencyBlocksS ? `${d.totals.latencyBlocksS.p50.toFixed(1)}s` : "—"}</div><div className="l">median event → callback (p95 {d.totals.latencyBlocksS?.p95.toFixed(1) ?? "—"}s)</div></div>
            <div className="figure"><div className="v">{d.totals.eventsSeen}</div><div className="l">real market events seen by the reactive contracts</div></div>
          </div>

          <div className="proto-grid" style={{ marginTop: 24 }}>
            {d.protocols.map((p) => <ProtoCard key={p.id} p={p} />)}
          </div>

          <div className="panel" style={{ marginTop: 24 }}>
            <div className="panel-head"><h3>Money on mainnet</h3><span className="mono small muted">all protocols, since deploy</span></div>
            <div className="panel-body">
              <dl className="kv">
                <dt>Real exits</dt><dd>{d.protocols.reduce((a, p) => a + p.callbacks.successfulExits, 0)} ({d.protocols.filter((p) => p.callbacks.successfulExits > 0).map((p) => p.name).join(", ") || "none yet"})</dd>
                <dt>Exited to lenders</dt><dd>{usdc(d.totals.exitedUsdc)} USDC</dd>
                <dt>Revenue (fee not enabled)</dt><dd>${usdc(d.revenueUsdc)}</dd>
                <dt>REACT spent on reactions</dt><dd>{d.totals.reactSpent}</dd>
                <dt>Callback gas paid (Base)</dt><dd>{Number(d.totals.gasPaidEth).toFixed(8)} ETH</dd>
              </dl>
              <p className="small muted" style={{ marginBottom: 0 }}>
                No profit, honestly: none of these markets is frozen and the fee isn't switched on. The real exits above are 1 USDC test positions that each agent withdrew straight back to its owner on the next refill; the agents then went back to listening at a 99% threshold.
              </p>
            </div>
          </div>

          <div className="panel table-wrap" style={{ marginTop: 24 }}>
            <table className="data">
              <thead>
                <tr><th>Protocol</th><th>① Market event (Base)</th><th>Refill</th><th>② react() (Reactive)</th><th>③ Callback (Base)</th><th>Latency</th><th>Agent</th></tr>
              </thead>
              <tbody>
                {d.loops.length === 0 && <tr><td colSpan={7} className="muted">Waiting for a big enough refill…</td></tr>}
                {d.loops.map((l) => (
                  <tr key={l.callbackTx + l.protocol}>
                    <td className="proto-cell"><ProtocolLogo id={l.protocol} size={18} /> {d.protocols.find((p) => p.id === l.protocol)?.name}</td>
                    <td><a href={basescan(`tx/${l.originTx}`)} target="_blank" rel="noreferrer">{short(l.originTx)} ↗</a></td>
                    <td>{l.refill ? `${usdc(l.refill)} USDC` : "—"}</td>
                    <td>{l.reactiveTx ? <a href={reactscan(`tx/${l.reactiveTx}`)} target="_blank" rel="noreferrer">{short(l.reactiveTx)} ↗</a> : "—"}</td>
                    <td><a href={basescan(`tx/${l.callbackTx}`)} target="_blank" rel="noreferrer">{short(l.callbackTx)} ↗</a></td>
                    <td>{l.latencyBlocksS.toFixed(1)}s{l.latencyTsS !== null ? <span className="muted"> · {l.latencyTsS}s ts</span> : null}</td>
                    <td><span className={`tag ${l.outcome.startsWith("exited") ? "exit" : "amber"}`}>{l.outcome}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
