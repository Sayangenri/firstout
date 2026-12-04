import { Fragment } from "react";
import { useApi } from "../hooks.ts";
import { short } from "../config.ts";

type Loop = {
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
type Resp =
  | { deployed: false }
  | {
      deployed: true;
      addresses: { reactive: string; factory: string; router: string; pool: string; agents: string[] };
      aave: { cash: string; supply: string; utilizationBps: number };
      reactive: { eventsSeen: number; dispatched: number; belowMinChunk: number; ignored: number; balance: string | null; spent: string | null; debt: string | null };
      callbacks: {
        delivered: number;
        exitAttempts: number;
        successfulExits: number;
        skipped: number;
        skipReasons: Record<string, number>;
        exitedUsdc: string;
        gasPaidEth: string;
        routerReservesEth: string | null;
        latencyBlocksS: { p50: number; p95: number; n: number } | null;
      };
      revenueUsdc: string;
      loops: Loop[];
    };

const basescan = (p: string) => `https://basescan.org/${p}`;
const reactscan = (p: string) => `https://reactscan.net/${p}`;
const usdc = (raw: string) => (Number(raw) / 1e6).toLocaleString("en-US", { maximumFractionDigits: 2 });
const musd = (raw: string) => `$${(Number(raw) / 1e12).toFixed(1)}M`;

/** Live mainnet panel: FirstOut on the real Aave V3 USDC market (Base) via Reactive mainnet. */
export function Mainnet() {
  const q = useApi<Resp>("/api/mainnet", 20_000);
  const d = q.data;
  return (
    <section className="section-rule">
      <h2>Mainnet · real Aave V3 on Base</h2>
      <p className="lead" style={{ marginTop: 0 }}>
        The same contracts, listening to the <strong>real Aave V3 USDC market on Base</strong> from <strong>Reactive mainnet</strong>.
        The armed agent holds no position and has a 99% threshold, so every big refill runs the full loop and the agent correctly declines.
        The testnet demo numbers on the rest of this page are unchanged.
      </p>
      {q.error && <div className="msg alarm">Couldn't load mainnet data: {(q.error as Error).message}</div>}
      {!d && !q.error && <p className="muted">Reading Base and Reactive mainnet…</p>}
      {d && !d.deployed && <p className="muted">Not deployed.</p>}
      {d && d.deployed && (
        <>
          <div className="figures">
            <div className="figure"><div className="v">{d.callbacks.delivered}</div><div className="l">full mainnet loops (Aave event → Reactive → callback)</div></div>
            <div className="figure"><div className="v">{d.callbacks.latencyBlocksS ? `${d.callbacks.latencyBlocksS.p50.toFixed(1)}s` : "—"}</div><div className="l">median event → callback (p95 {d.callbacks.latencyBlocksS?.p95.toFixed(1) ?? "—"}s)</div></div>
            <div className="figure"><div className="v">{d.reactive.eventsSeen}</div><div className="l">real Aave USDC events seen by the reactive contract</div></div>
            <div className="figure"><div className="v">{(d.aave.utilizationBps / 100).toFixed(1)}%</div><div className="l">Aave USDC utilization now ({musd(d.aave.cash)} cash of {musd(d.aave.supply)})</div></div>
          </div>

          <div className="cols" style={{ marginTop: 24 }}>
            <div className="panel">
              <div className="panel-head"><h3>Results and money</h3><span className="mono small muted">since deploy</span></div>
              <div className="panel-body">
                <dl className="kv">
                  <dt>Exits that paid out</dt><dd>{d.callbacks.successfulExits} · {usdc(d.callbacks.exitedUsdc)} USDC</dd>
                  <dt>Revenue (fee not enabled)</dt><dd>${usdc(d.revenueUsdc)}</dd>
                  <dt>Agent decisions</dt>
                  <dd>{Object.entries(d.callbacks.skipReasons).map(([k, v]) => `${v} × ${k}`).join(", ") || "—"}</dd>
                  <dt>Refills under the 10,000 USDC minimum</dt><dd>{d.reactive.belowMinChunk} (no callback, by design)</dd>
                  <dt>REACT spent on reactions</dt><dd>{d.reactive.spent ?? "—"} · {d.reactive.balance ? Number(d.reactive.balance).toFixed(3) : "—"} left</dd>
                  <dt>Callback gas paid (Base)</dt><dd>{Number(d.callbacks.gasPaidEth).toFixed(8)} ETH</dd>
                  <dt>Reactive debt</dt><dd className="text">{d.reactive.debt === "0" ? <span className="tag exit">0 · healthy</span> : <span className="tag alarm">{d.reactive.debt}</span>}</dd>
                </dl>
                <p className="small muted" style={{ marginBottom: 0 }}>
                  No profit yet, honestly: the market isn't frozen, the agent holds no money, and the fee isn't switched on. An exit would only fire if Aave USDC reached 99% utilization.
                </p>
              </div>
            </div>
            <div className="panel">
              <div className="panel-head"><h3>Contracts</h3><span className="mono small muted">unaudited</span></div>
              <div className="panel-body">
                <dl className="kv">
                  <dt>FirstOutReactive (Reactive 1597)</dt><dd><a href={reactscan(`address/${d.addresses.reactive}`)} target="_blank" rel="noreferrer">{short(d.addresses.reactive)} ↗</a></dd>
                  <dt>FirstOutRouter (Base)</dt><dd><a href={basescan(`address/${d.addresses.router}`)} target="_blank" rel="noreferrer">{short(d.addresses.router)} ↗</a></dd>
                  <dt>ExitAgentFactory (Base)</dt><dd><a href={basescan(`address/${d.addresses.factory}`)} target="_blank" rel="noreferrer">{short(d.addresses.factory)} ↗</a></dd>
                  {d.addresses.agents.map((a) => (
                    <Fragment key={a}><dt>Armed agent</dt><dd><a href={basescan(`address/${a}`)} target="_blank" rel="noreferrer">{short(a)} ↗</a></dd></Fragment>
                  ))}
                  <dt>Watched: Aave V3 Pool (Base)</dt><dd><a href={basescan(`address/${d.addresses.pool}`)} target="_blank" rel="noreferrer">{short(d.addresses.pool)} ↗</a></dd>
                </dl>
              </div>
            </div>
          </div>

          <div className="panel table-wrap" style={{ marginTop: 24 }}>
            <table className="data">
              <thead>
                <tr><th>① Aave event (Base)</th><th>Refill</th><th>② react() (Reactive)</th><th>③ Callback (Base)</th><th>Latency</th><th>Agent</th></tr>
              </thead>
              <tbody>
                {d.loops.length === 0 && <tr><td colSpan={6} className="muted">Waiting for a refill of 10,000 USDC or more…</td></tr>}
                {d.loops.map((l) => (
                  <tr key={l.callbackTx}>
                    <td><a href={basescan(`tx/${l.originTx}`)} target="_blank" rel="noreferrer">{short(l.originTx)} ↗</a></td>
                    <td>{l.refill ? `${usdc(l.refill)} USDC` : "—"}</td>
                    <td>{l.reactiveTx ? <a href={reactscan(`tx/${l.reactiveTx}`)} target="_blank" rel="noreferrer">{short(l.reactiveTx)} ↗</a> : "—"}</td>
                    <td><a href={basescan(`tx/${l.callbackTx}`)} target="_blank" rel="noreferrer">{short(l.callbackTx)} ↗</a></td>
                    <td>{l.latencyBlocksS.toFixed(1)}s{l.latencyTsS !== null ? <span className="muted"> · {l.latencyTsS}s ts</span> : null}</td>
                    <td><span className="tag amber">{l.outcome}</span></td>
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
