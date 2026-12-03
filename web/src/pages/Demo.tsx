import { useState } from "react";
import { Link } from "react-router-dom";
import { parseUnits, type Hex } from "viem";
import { useAccount, useWriteContract } from "wagmi";
import { UtilBar } from "../components/Gauge.tsx";
import { ConnectButton } from "../components/Layout.tsx";
import { Timeline } from "../components/Timeline.tsx";
import { TxAction } from "../components/TxAction.tsx";
import { abi, addresses, explorer, fmtUsd, short } from "../config.ts";
import { useApi, useMe, usePool } from "../hooks.ts";

type ServerResult = {
  action: string;
  txs?: { label: string; hash: string; status: string }[];
  originTx?: Hex;
  note?: string;
  winner?: string;
  error?: string;
};
type Run = { originTx: string; label: string; at: number };

export function Demo() {
  const { isConnected, address } = useAccount();
  const pool = usePool();
  const me = useMe();
  const { writeContractAsync } = useWriteContract();
  const [supplyAmt, setSupplyAmt] = useState(1000);
  const [repayAmt, setRepayAmt] = useState(300);
  const [delay, setDelay] = useState(3000);
  const [runs, setRuns] = useState<Run[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [last, setLast] = useState<ServerResult | null>(null);
  const health = useApi<{ ok: boolean }>("/api/health", 30_000);

  async function server(path: string, label: string) {
    setBusy(label);
    setLast(null);
    try {
      const r = await fetch(path, { method: "POST" });
      const body: ServerResult = await r.json();
      setLast(body);
      if (body.originTx) setRuns((rs) => [{ originTx: body.originTx!, label: `${label} · ${new Date().toLocaleTimeString()}`, at: Date.now() }, ...rs].slice(0, 6));
    } catch (e) {
      setLast({ action: label, error: (e as Error).message });
    } finally {
      setBusy(null);
      pool.refetch();
    }
  }

  const frozen = (pool.utilizationBps ?? 0) >= 10_000;
  const faucetReadyAt = me.lastFaucet && me.lastFaucet > 0n ? Number(me.lastFaucet) * 1000 + 3_600_000 : 0;
  const faucetWait = faucetReadyAt > Date.now() ? Math.ceil((faucetReadyAt - Date.now()) / 60_000) : 0;
  const supplyRaw = parseUnits(String(supplyAmt || 0), 6);

  return (
    <>
      <p className="kicker">Demo · Base Sepolia × Reactive Lasna</p>
      <h1>Freeze a pool. Watch your exit.</h1>
      <p className="lead">
        Lend, arm FirstOut, freeze the pool and watch your own withdraw fail. Then repay and follow the refill across
        both chains until it lands in a lender's wallet.
      </p>
      {health.data && !health.data.ok && <div className="msg alarm">The Reactive contract or the Router needs funding, so the loop may not fire.</div>}
      {health.error && <div className="msg amber">Demo server unreachable. The market buttons won't work.</div>}

      <div className="cols-demo">
        <aside className="sticky">
          <section className="panel">
            <div className="panel-body">
              <UtilBar bps={pool.utilizationBps} />
              <dl className="kv" style={{ marginTop: 16 }}>
                <dt>Cash</dt><dd>{pool.cash === undefined ? "—" : fmtUsd(pool.cash)}</dd>
                <dt>Borrowed</dt><dd>{pool.debt === undefined ? "—" : fmtUsd(pool.debt)}</dd>
              </dl>
            </div>
            <div className="panel-head" style={{ borderTop: "1px solid var(--ink)" }}><h3>Your wallet</h3></div>
            <div className="panel-body">
              {isConnected ? (
                <dl className="kv">
                  <dt>dUSDC</dt><dd>{me.usdc === undefined ? "—" : fmtUsd(me.usdc)}</dd>
                  <dt>daUSDC lent</dt><dd>{me.aUsdc === undefined ? "—" : fmtUsd(me.aUsdc)}</dd>
                  <dt>Agent</dt>
                  <dd className="text">{me.agent ? (me.armed ? <span className="tag exit">Armed</span> : <span className="tag amber">Disarmed</span>) : <Link to="/arm">arm →</Link>}</dd>
                </dl>
              ) : (
                <ConnectButton />
              )}
            </div>
          </section>
        </aside>

        <div>
          <section className="panel">
            <div className="panel-head"><h2>Lender</h2><span className="small muted">signed by your wallet</span></div>
            <ol className="actions-list">
              <li>
                <span className="step-no">01</span>
                <div className="action-body">
                  <div><div className="action-title">Get test dUSDC</div><span className="small muted">10,000 per hour per address</span></div>
                  <TxAction
                    label="Get 10,000 dUSDC"
                    disabled={faucetWait > 0}
                    note={faucetWait > 0 ? `Faucet ready in about ${faucetWait} min` : undefined}
                    sign={{ contract: "DemoUSDC", address: addresses.usdc, fn: "faucet", args: [] }}
                    send={() => writeContractAsync({ address: addresses.usdc, abi: abi.erc20, functionName: "faucet" })}
                    onDone={() => me.refetch()}
                  />
                </div>
              </li>
              <li>
                <span className="step-no">02</span>
                <div className="action-body">
                  <div className="action-title">Lend into the pool</div>
                  <label className="inline">Amount <input type="number" min={1} value={supplyAmt} onChange={(e) => setSupplyAmt(Number(e.target.value))} /> dUSDC</label>
                  <div className="inline" style={{ alignItems: "flex-start" }}>
                    <TxAction
                      label="A · Approve"
                      variant="plain"
                      sign={{ contract: "DemoUSDC", address: addresses.usdc, fn: "approve", args: [["spender", `DemoPool ${short(addresses.pool)}`], ["amount", `${supplyAmt} dUSDC`]] }}
                      send={() => writeContractAsync({ address: addresses.usdc, abi: abi.erc20, functionName: "approve", args: [addresses.pool, supplyRaw] })}
                    />
                    <TxAction
                      label="B · Supply"
                      sign={{ contract: "DemoPool", address: addresses.pool, fn: "supply", args: [["asset", "dUSDC"], ["amount", `${supplyAmt} dUSDC`], ["onBehalfOf", "you"]] }}
                      send={() => writeContractAsync({ address: addresses.pool, abi: abi.pool, functionName: "supply", args: [addresses.usdc, supplyRaw, address!, 0] })}
                      onDone={() => me.refetch()}
                    />
                  </div>
                  <span className="small muted">If the pool is frozen, other armed lenders' agents will grab this cash within seconds. That's the race.</span>
                </div>
              </li>
              <li>
                <span className="step-no">03</span>
                <div className="action-body">
                  <div className="action-title">Arm FirstOut</div>
                  <Link className="btn" to="/arm">Open the wizard <span className="arrow">→</span></Link>
                </div>
              </li>
              <li>
                <span className="step-no">05</span>
                <div className="action-body">
                  <div><div className="action-title">Try a normal withdraw</div><span className="small muted">{frozen ? "The pool is frozen, so this fails on-chain. That's the point." : "Freeze the pool first (step 04) to see it fail."}</span></div>
                  <TxAction
                    label="Withdraw everything"
                    variant="alarm"
                    sign={{ contract: "DemoPool", address: addresses.pool, fn: "withdraw", args: [["asset", "dUSDC"], ["amount", "all"], ["to", "you"], ["gas", "fixed 150,000, so a failure is mined and visible"]] }}
                    send={() => writeContractAsync({ address: addresses.pool, abi: abi.pool, functionName: "withdraw", args: [addresses.usdc, 2n ** 256n - 1n, address!], gas: 150_000n })}
                    onDone={() => me.refetch()}
                  />
                </div>
              </li>
            </ol>
          </section>

          <section className="panel" style={{ marginTop: 24 }}>
            <div className="panel-head">
              <h2>Market</h2>
              <span className="small muted">demo borrower <a href={explorer.baseAddr(addresses.demoBorrower)} target="_blank" rel="noreferrer" className="mono">{short(addresses.demoBorrower)}</a> · key stays on the server · 1 action / 20 s</span>
            </div>
            <ol className="actions-list">
              <li>
                <span className="step-no">04</span>
                <div className="action-body">
                  <div><div className="action-title">Freeze the pool</div><span className="small muted">The borrower takes all cash, so utilization hits 100%.</span></div>
                  <button className="btn dark" disabled={!!busy} onClick={() => server("/api/freeze", "Freeze")}>{busy === "Freeze" ? "Freezing…" : "Freeze"}</button>
                </div>
              </li>
              <li>
                <span className="step-no">06</span>
                <div className="action-body">
                  <div><div className="action-title">Repay: cash returns</div><span className="small muted">Starts the full loop. Follow it in the recorder below.</span></div>
                  <div className="inline">
                    <input type="number" min={1} max={5000} value={repayAmt} onChange={(e) => setRepayAmt(Number(e.target.value))} aria-label="Repay amount" />
                    <span>dUSDC</span>
                    <button className="btn exit" disabled={!!busy} onClick={() => server(`/api/repay?amount=${repayAmt}`, `Repay ${repayAmt}`)}>
                      {busy?.startsWith("Repay") ? "Repaying…" : "Repay"} <span className="arrow">→</span>
                    </button>
                  </div>
                </div>
              </li>
              <li>
                <span className="step-no">07</span>
                <div className="action-body">
                  <div><div className="action-title">Race</div><span className="small muted">A manual lender tries to withdraw the same refill after a delay. Who gets it?</span></div>
                  <div className="inline">
                    <input type="number" min={0} max={15000} step={500} value={delay} onChange={(e) => setDelay(Number(e.target.value))} aria-label="Delay in ms" />
                    <span>ms delay</span>
                    <button className="btn" disabled={!!busy} onClick={() => server(`/api/race?amount=${repayAmt}&delayMs=${delay}`, `Race ${repayAmt}`)}>
                      {busy?.startsWith("Race") ? "Racing…" : "Start race"}
                    </button>
                  </div>
                </div>
              </li>
              <li>
                <span className="step-no">08</span>
                <div className="action-body">
                  <div><div className="action-title">Reset</div><span className="small muted">Repay all demo debt. The pool goes back to normal.</span></div>
                  <button className="btn" disabled={!!busy} onClick={() => server("/api/reset", "Reset")}>{busy === "Reset" ? "Resetting…" : "Reset"}</button>
                </div>
              </li>
            </ol>
            {last && <ServerResultView r={last} />}
          </section>
        </div>
      </div>

      <section className="section-rule">
        <h2>Flight recorder</h2>
        {runs.length === 0 ? (
          <p className="muted">Press <strong>Repay</strong> or <strong>Start race</strong> to record one refill across Base → Lasna → Base.</p>
        ) : (
          runs.map((r) => <Timeline key={r.originTx} originTx={r.originTx} label={r.label} startedAt={r.at} />)
        )}
      </section>

      <p className="small muted">
        Demo simplifications: DemoPool has Aave V3's functions and events, but borrowing needs no collateral (only the
        demo borrower may borrow) and there's no interest. FirstOut's contracts depend only on the Aave V3 interface.
      </p>
    </>
  );
}

function ServerResultView({ r }: { r: ServerResult }) {
  if (r.error) return <div className="msg alarm small" style={{ margin: 16 }}>{r.error}</div>;
  return (
    <div className={`msg small ${r.winner === "FirstOut" ? "exit" : r.winner ? "alarm" : ""}`} style={{ margin: 16 }}>
      {r.winner && <div><strong>Winner: {r.winner}.</strong></div>}
      {r.note && <div>{r.note}</div>}
      {r.txs?.map((t) => (
        <div key={t.hash} className="mono">
          {t.status === "success" ? "OK  " : "FAIL"} {t.label} · <a href={explorer.baseTx(t.hash)} target="_blank" rel="noreferrer">{short(t.hash)}</a>
        </div>
      ))}
    </div>
  );
}
