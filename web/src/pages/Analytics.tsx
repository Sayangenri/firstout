import { Fragment, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { explorer, fmtUsd, short } from "../config.ts";
import { useApi } from "../hooks.ts";
import { Revenue, type RevenueData } from "../components/Revenue.tsx";
import { Mainnet } from "../components/Mainnet.tsx";
import { FeeSummary } from "../components/FeeSummary.tsx";

type Flow = { count: number; total: string };
type AgentRow = {
  agent: string;
  owner: string;
  createdBlock: number;
  createdTx: string;
  attempts: number;
  wins: number;
  exited: string;
  skips: number;
  skipReasons: Record<string, number>;
  failed: number;
  lastActivityBlock: number;
  live: { armed: boolean; threshold: number; mode: number; amountValue: string; minChunk: string; expiry: number; cooldown: number; exitedTotal: string; ownerDaUsdc: string; allowance: string } | null;
};
type Resp = {
  indexedFromBlock: number;
  indexedToBlock: number;
  pool: { cash: string; debt: string; supply: string; utilizationBps: number; supplied: Flow; withdrawn: Flow; withdrawnViaFirstOut: Flow; borrowed: Flow; repaid: Flow; uniqueLenders: number; uniqueBorrowers: number };
  agents: { created: number; armedNow: number; registeredOnLasna: number | null; ruleUpdates: number; disarms: number; list: AgentRow[] };
  firstout: {
    refillsSeen: number;
    callbacksDelivered: number;
    exitAttempts: number;
    successfulExits: number;
    skipped: number;
    failed: number;
    exitedTotal: string;
    refillsWithAnExit: number;
    skipReasons: Record<string, number>;
    latencyBlocksS: { p50: number; p95: number; max: number; n: number } | null;
  };
  funding: { reactive: { balance: string | null; reserves: string | null; debt: string | null }; router: { reserves: string | null; debt: string | null } };
  revenue: RevenueData;
  recent: { block: number; tx: string; type: string; amount: string | null; who: string; viaFirstOut: boolean }[];
};

/** Single-series horizontal bars: one hue, value labeled at the end, hover shows the exact figure. */
function Bars({ rows, unit, tone = "ink" }: { rows: { label: string; value: number; sub?: string }[]; unit: string; tone?: "ink" | "exit" | "amber" }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <div className="bars" role="list">
      {rows.map((r) => (
        <div key={r.label} className="bar-row2" role="listitem" title={`${r.label}: ${r.value.toLocaleString("en-US")} ${unit}${r.sub ? ` · ${r.sub}` : ""}`}>
          <span className="bar-label">{r.label}</span>
          <div className="bar-track"><div className={`bar-fill ${tone}`} style={{ width: `${(r.value / max) * 100}%` }} /></div>
          <span className="bar-value num">{r.value.toLocaleString("en-US", { maximumFractionDigits: 2 })}{r.sub ? <span className="muted"> · {r.sub}</span> : null}</span>
        </div>
      ))}
    </div>
  );
}

const usd = (raw: string) => Number(raw) / 1e6;
const tx = (n: number) => `${n} tx${n === 1 ? "" : "s"}`;

const TABS = [
  { id: "revenue", label: "Revenue" },
  { id: "mainnet", label: "Mainnet" },
  { id: "testnet", label: "Testnet demo" },
  { id: "activity", label: "Activity" },
] as const;
type Tab = (typeof TABS)[number]["id"];
const fromHash = (): Tab => (TABS.find((t) => `#${t.id}` === window.location.hash)?.id ?? "revenue");

export function Analytics() {
  const [tab, setTab] = useState<Tab>(fromHash);
  useEffect(() => {
    const on = () => setTab(fromHash());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  const q = useApi<Resp>("/api/analytics", 10_000);
  const d = q.data;
  const now = Math.floor(Date.now() / 1000);

  return (
    <>
      <h1>Analytics</h1>
      <p className="lead">Live numbers from the chain: the revenue model, mainnet on Aave, Compound and Morpho, and the testnet demo.</p>
      <FeeSummary />
      <nav className="tabs" role="tablist" aria-label="Analytics sections">
        {TABS.map((t) => (
          <a key={t.id} href={`#${t.id}`} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : ""}>
            {t.label}
          </a>
        ))}
      </nav>

      {tab === "mainnet" && <Mainnet />}

      {tab !== "mainnet" && q.error && <div className="msg alarm">Couldn't load analytics: {(q.error as Error).message}</div>}
      {tab !== "mainnet" && !d && !q.error && <p className="muted">Indexing the chain… this takes a few seconds after the server starts.</p>}

      {d && (
        <>
          {tab === "revenue" && <Revenue data={d.revenue} />}

          {tab === "testnet" && (
            <>

          {/* ---------------------------------------------------------------- agents */}
          <section className="section-rule">
            <h2>Agents · testnet demo</h2>
            <div className="figures" style={{ marginBottom: 24 }}>
            <div className="figure"><div className="v">{d.agents.created}</div><div className="l">agents created · {d.agents.armedNow} armed now</div></div>
            <div className="figure"><div className="v">{fmtUsd(d.firstout.exitedTotal, 0)}</div><div className="l">dUSDC exited by FirstOut</div></div>
            <div className="figure"><div className="v">{d.firstout.successfulExits}<span className="muted small"> / {d.firstout.exitAttempts}</span></div><div className="l">successful exits / exit attempts</div></div>
            <div className="figure"><div className="v">{d.firstout.latencyBlocksS ? `${d.firstout.latencyBlocksS.p50.toFixed(1)}s` : "—"}</div><div className="l">median repay → exit (p95 {d.firstout.latencyBlocksS?.p95.toFixed(1) ?? "—"}s)</div></div>
          </div>
            <div className="cols">
              <div className="panel">
                <div className="panel-head"><h3>Exited per lender</h3><span className="mono small muted">dUSDC</span></div>
                <div className="panel-body">
                  <Bars
                    unit="dUSDC"
                    tone="exit"
                    rows={d.agents.list.map((a) => ({ label: short(a.owner), value: usd(a.exited), sub: `${a.wins} win${a.wins === 1 ? "" : "s"}` }))}
                  />
                </div>
              </div>
              <div className="panel">
                <div className="panel-head"><h3>Registry</h3></div>
                <div className="panel-body">
                  <dl className="kv">
                    <dt>Created (factory)</dt><dd>{d.agents.created}</dd>
                    <dt>Registered on Lasna</dt><dd>{d.agents.registeredOnLasna ?? "—"}</dd>
                    <dt>Armed and unexpired now</dt><dd>{d.agents.armedNow}</dd>
                    <dt>Rule updates · disarms</dt><dd>{d.agents.ruleUpdates} · {d.agents.disarms}</dd>
                  </dl>
                </div>
              </div>
            </div>

            <div className="panel table-wrap" style={{ marginTop: 24 }}>
              <table className="data">
                <thead>
                  <tr>
                    <th>Agent</th><th>Owner</th><th>Status</th><th>Threshold</th><th>Min chunk</th><th>Attempts</th><th>Wins</th><th>Exited</th><th>Skips</th><th>Owner daUSDC</th><th>Approval</th><th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {d.agents.list.map((a) => {
                    const st = !a.live ? "—" : !a.live.armed ? "disarmed" : a.live.expiry <= now ? "expired" : "armed";
                    return (
                      <tr key={a.agent}>
                        <td><Link to={`/position?agent=${a.agent}`}>{short(a.agent)}</Link></td>
                        <td><a href={explorer.baseAddr(a.owner)} target="_blank" rel="noreferrer">{short(a.owner)}</a></td>
                        <td><span className={`tag ${st === "armed" ? "exit" : "amber"}`}>{st}</span></td>
                        <td>{a.live ? `${a.live.threshold / 100}%` : "—"}</td>
                        <td>{a.live ? fmtUsd(a.live.minChunk) : "—"}</td>
                        <td>{a.attempts}</td>
                        <td>{a.wins}</td>
                        <td>{fmtUsd(a.exited)}</td>
                        <td title={Object.entries(a.skipReasons).map(([k, v]) => `${k}: ${v}`).join(", ")}>{a.skips}{a.skips ? <span className="muted"> ({Object.keys(a.skipReasons).join(", ")})</span> : null}</td>
                        <td>{a.live ? fmtUsd(a.live.ownerDaUsdc) : "—"}</td>
                        <td>{a.live ? (BigInt(a.live.allowance) > 10n ** 30n ? "unlimited" : fmtUsd(a.live.allowance)) : "—"}</td>
                        <td><a href={explorer.baseTx(a.createdTx)} target="_blank" rel="noreferrer">block {a.createdBlock}</a></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          {/* ---------------------------------------------------------------- money */}
          <section className="section-rule">
            <h2>Money in the pool</h2>
            <div className="cols">
              <div className="panel">
                <div className="panel-head"><h3>Lifetime flows</h3><span className="mono small muted">dUSDC · since the pool was created</span></div>
                <div className="panel-body">
                  <Bars
                    unit="dUSDC"
                    rows={[
                      { label: "Supplied by lenders", value: usd(d.pool.supplied.total), sub: tx(d.pool.supplied.count) },
                      { label: "Borrowed", value: usd(d.pool.borrowed.total), sub: tx(d.pool.borrowed.count) },
                      { label: "Repaid", value: usd(d.pool.repaid.total), sub: tx(d.pool.repaid.count) },
                      { label: "Withdrawn (all)", value: usd(d.pool.withdrawn.total), sub: tx(d.pool.withdrawn.count) },
                      { label: "…of which by FirstOut", value: usd(d.pool.withdrawnViaFirstOut.total), sub: tx(d.pool.withdrawnViaFirstOut.count) },
                    ]}
                  />
                </div>
              </div>
              <div className="panel">
                <div className="panel-head"><h3>Right now</h3></div>
                <div className="panel-body">
                  <dl className="kv">
                    <dt>Utilization</dt><dd className="text">{d.pool.utilizationBps >= 10_000 ? <span className="tag alarm">100% · frozen</span> : `${(d.pool.utilizationBps / 100).toFixed(2)}%`}</dd>
                    <dt>Cash available</dt><dd>{fmtUsd(d.pool.cash)}</dd>
                    <dt>Borrowed (outstanding)</dt><dd>{fmtUsd(d.pool.debt)}</dd>
                    <dt>Total supplied (daUSDC)</dt><dd>{fmtUsd(d.pool.supply)}</dd>
                    <dt>Unique lenders · borrowers</dt><dd>{d.pool.uniqueLenders} · {d.pool.uniqueBorrowers}</dd>
                  </dl>
                </div>
              </div>
            </div>
          </section>

          {/* ---------------------------------------------------------------- FirstOut */}
          <section className="section-rule">
            <h2>FirstOut performance</h2>
            <div className="cols">
              <div className="panel">
                <div className="panel-head"><h3>Pipeline</h3><span className="mono small muted">current deployment (v2)</span></div>
                <div className="panel-body">
                  <Bars
                    unit="events"
                    rows={[
                      { label: "Refills into the pool", value: d.firstout.refillsSeen },
                      { label: "Callbacks delivered", value: d.firstout.callbacksDelivered },
                      { label: "Exit attempts", value: d.firstout.exitAttempts },
                      { label: "Successful exits", value: d.firstout.successfulExits },
                      { label: "Skipped (rules)", value: d.firstout.skipped },
                      { label: "Reverted", value: d.firstout.failed },
                    ]}
                  />
                  <p className="small muted" style={{ marginBottom: 0 }}>
                    One callback per refill calls every armed agent. The first agent takes the cash, and the rest skip with "nothing left". That's why skips are higher than wins.
                  </p>
                </div>
              </div>
              <div className="panel">
                <div className="panel-head"><h3>Why agents skipped</h3><span className="mono small muted">on-chain Skipped reasons</span></div>
                <div className="panel-body">
                  {Object.keys(d.firstout.skipReasons).length === 0 ? (
                    <p className="muted">No skips yet.</p>
                  ) : (
                    <Bars unit="skips" tone="amber" rows={Object.entries(d.firstout.skipReasons).map(([k, v]) => ({ label: k, value: v }))} />
                  )}
                  <dl className="kv" style={{ marginTop: 14 }}>
                    <dt>Refills that paid someone</dt><dd>{d.firstout.refillsWithAnExit} / {d.firstout.callbacksDelivered}</dd>
                    <dt>Latency p50 · p95 · max</dt>
                    <dd>{d.firstout.latencyBlocksS ? `${d.firstout.latencyBlocksS.p50.toFixed(1)} · ${d.firstout.latencyBlocksS.p95.toFixed(1)} · ${d.firstout.latencyBlocksS.max.toFixed(1)} s` : "—"}</dd>
                  </dl>
                </div>
              </div>
            </div>
          </section>

            </>
          )}

          {tab === "activity" && (
            <>
          {/* ---------------------------------------------------------------- funding */}
          <section className="section-rule">
            <h2>Running costs · testnet</h2>
            <div className="panel">
              <dl className="kv" style={{ padding: "4px 16px" }}>
                <dt>Reactive contract (Lasna): reserves + balance</dt>
                <dd>{d.funding.reactive.reserves ? Number(d.funding.reactive.reserves).toFixed(4) : "—"} + {d.funding.reactive.balance ? Number(d.funding.reactive.balance).toFixed(4) : "—"} lREACT</dd>
                <dt>Reactive contract debt</dt>
                <dd className="text">{d.funding.reactive.debt === "0" ? <span className="tag exit">0 · healthy</span> : <span className="tag alarm">{d.funding.reactive.debt}</span>}</dd>
                <dt>Router callback reserves (Base)</dt>
                <dd>{d.funding.router.reserves ? Number(d.funding.router.reserves).toFixed(6) : "—"} ETH</dd>
                <dt>Router debt</dt>
                <dd className="text">{d.funding.router.debt === "0" ? <span className="tag exit">0 · healthy</span> : <span className="tag alarm">{d.funding.router.debt}</span>}</dd>
              </dl>
            </div>
          </section>

          {/* ---------------------------------------------------------------- activity */}
          <section className="section-rule">
            <h2>Latest activity · testnet</h2>
            <div className="panel table-wrap">
              <table className="data">
                <thead><tr><th>Block</th><th>Event</th><th>Amount</th><th>Account</th><th>Tx</th></tr></thead>
                <tbody>
                  {d.recent.map((r) => (
                    <Fragment key={r.tx + r.type}>
                      <tr>
                        <td>{r.block}</td>
                        <td>{r.type === "Withdraw" && r.viaFirstOut ? <span className="tag exit">Withdraw · FirstOut</span> : <span className="tag ghost">{r.type}</span>}</td>
                        <td>{r.amount ? fmtUsd(r.amount) : "—"}</td>
                        <td>{short(r.who)}</td>
                        <td><a href={explorer.baseTx(r.tx)} target="_blank" rel="noreferrer">{short(r.tx)} ↗</a></td>
                      </tr>
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="small muted">Indexed blocks {d.indexedFromBlock.toLocaleString()} → {d.indexedToBlock.toLocaleString()} on Base Sepolia. Refreshes every 10 s.</p>
          </section>
            </>
          )}
        </>
      )}
    </>
  );
}
