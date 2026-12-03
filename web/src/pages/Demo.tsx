import { useState } from "react";
import { Link } from "react-router-dom";
import { parseUnits, type Hex } from "viem";
import { useAccount, useWriteContract } from "wagmi";
import { Gauge } from "../components/Gauge.tsx";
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
  retryAfterS?: number;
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
      if (body.originTx) setRuns((rs) => [{ originTx: body.originTx!, label: `${label} (${new Date().toLocaleTimeString()})`, at: Date.now() }, ...rs].slice(0, 6));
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
    <div className="page demo">
      <h1>Demo control room</h1>
      <p className="lead">
        Run the whole story on testnet: lend, arm FirstOut, freeze the pool, watch your own withdraw fail, then watch a
        repayment come back and land in your wallet about 1 second later.
      </p>
      {health.data && !health.data.ok && <div className="notice err">The Reactive contract or Router needs funding: the loop may not fire.</div>}
      {health.error && <div className="notice warn">Demo server unreachable: the server buttons (Freeze, Repay, Race, Reset) won't work.</div>}

      <div className="grid-demo">
        <div className="card center">
          <Gauge bps={pool.utilizationBps} />
          <dl className="kv">
            <dt>Cash</dt>
            <dd>{pool.cash === undefined ? "…" : `${fmtUsd(pool.cash)} dUSDC`}</dd>
            <dt>Borrowed</dt>
            <dd>{pool.debt === undefined ? "…" : `${fmtUsd(pool.debt)} dUSDC`}</dd>
          </dl>
          {isConnected && (
            <dl className="kv">
              <dt>Your dUSDC</dt>
              <dd>{me.usdc === undefined ? "…" : fmtUsd(me.usdc)}</dd>
              <dt>Your daUSDC</dt>
              <dd>{me.aUsdc === undefined ? "…" : fmtUsd(me.aUsdc)}</dd>
              <dt>Your agent</dt>
              <dd>{me.agent ? (me.armed ? <span className="ok">armed</span> : <span className="warn-text">disarmed</span>) : <Link to="/arm">not armed →</Link>}</dd>
            </dl>
          )}
        </div>

        <div className="controls">
          <section className="card">
            <h3>You (your wallet)</h3>
            <div className="ctrl">
              <span className="num">1</span>
              <TxAction
                label="Get 10,000 test USDC"
                disabled={faucetWait > 0}
                note={faucetWait > 0 ? `Faucet cooldown: about ${faucetWait} min left` : "Once per hour per address"}
                sign={{ contract: "DemoUSDC", address: addresses.usdc, fn: "faucet", args: [] }}
                send={() => writeContractAsync({ address: addresses.usdc, abi: abi.erc20, functionName: "faucet" })}
                onDone={() => me.refetch()}
              />
            </div>
            <div className="ctrl">
              <span className="num">2</span>
              <div className="stack">
                <label className="inline">
                  Supply <input type="number" min={1} value={supplyAmt} onChange={(e) => setSupplyAmt(Number(e.target.value))} /> dUSDC
                </label>
                <TxAction
                  label="a) Approve dUSDC"
                  variant="default"
                  sign={{ contract: "DemoUSDC", address: addresses.usdc, fn: "approve", args: [["spender", `DemoPool ${short(addresses.pool)}`], ["amount", `${supplyAmt} dUSDC`]] }}
                  send={() => writeContractAsync({ address: addresses.usdc, abi: abi.erc20, functionName: "approve", args: [addresses.pool, supplyRaw] })}
                />
                <TxAction
                  label="b) Supply"
                  sign={{ contract: "DemoPool", address: addresses.pool, fn: "supply", args: [["asset", "dUSDC"], ["amount", `${supplyAmt} dUSDC`], ["onBehalfOf", "you"]] }}
                  send={() => writeContractAsync({ address: addresses.pool, abi: abi.pool, functionName: "supply", args: [addresses.usdc, supplyRaw, address!, 0] })}
                  onDone={() => me.refetch()}
                />
              </div>
            </div>
            <div className="ctrl">
              <span className="num">3</span>
              <Link className="btn" to="/arm">Arm FirstOut →</Link>
            </div>
            <div className="ctrl">
              <span className="num">5</span>
              <TxAction
                label="Try a normal withdraw"
                variant="danger"
                note={frozen ? "The pool is frozen, so this will fail on-chain. That's the point." : "Freeze the pool first to see it fail."}
                sign={{ contract: "DemoPool", address: addresses.pool, fn: "withdraw", args: [["asset", "dUSDC"], ["amount", `${me.aUsdc ? fmtUsd(me.aUsdc) : "all"} (all)`], ["to", "you"], ["gas", "fixed 150,000 (so a failure is mined and visible)"]] }}
                send={() =>
                  writeContractAsync({
                    address: addresses.pool,
                    abi: abi.pool,
                    functionName: "withdraw",
                    args: [addresses.usdc, 2n ** 256n - 1n, address!],
                    gas: 150_000n,
                  })
                }
                onDone={() => me.refetch()}
              />
            </div>
          </section>

          <section className="card">
            <h3>The market (demo server)</h3>
            <p className="muted small">
              These buttons use the demo borrower wallet <a href={explorer.baseAddr(addresses.demoBorrower)} target="_blank" rel="noreferrer" className="mono">{short(addresses.demoBorrower)}</a>,
              whose key stays on the server. Limit: one action per 20 s per visitor.
            </p>
            <div className="ctrl">
              <span className="num">4</span>
              <button className="btn" disabled={!!busy} onClick={() => server("/api/freeze", "Freeze")}>
                {busy === "Freeze" ? "Freezing…" : "Freeze pool (borrow all cash)"}
              </button>
            </div>
            <div className="ctrl">
              <span className="num">6</span>
              <label className="inline">
                Repay <input type="number" min={1} max={5000} value={repayAmt} onChange={(e) => setRepayAmt(Number(e.target.value))} /> dUSDC
              </label>
              <button className="btn primary" disabled={!!busy} onClick={() => server(`/api/repay?amount=${repayAmt}`, `Repay ${repayAmt}`)}>
                {busy?.startsWith("Repay") ? "Repaying…" : "Repay → watch FirstOut"}
              </button>
            </div>
            <div className="ctrl">
              <span className="num">7</span>
              <label className="inline">
                Race: a manual lender withdraws after <input type="number" min={0} max={15000} step={500} value={delay} onChange={(e) => setDelay(Number(e.target.value))} /> ms
              </label>
              <button className="btn" disabled={!!busy} onClick={() => server(`/api/race?amount=${repayAmt}&delayMs=${delay}`, `Race ${repayAmt}`)}>
                {busy?.startsWith("Race") ? "Racing…" : "Race mode"}
              </button>
            </div>
            <div className="ctrl">
              <span className="num">8</span>
              <button className="btn ghost" disabled={!!busy} onClick={() => server("/api/reset", "Reset")}>
                {busy === "Reset" ? "Resetting…" : "Reset (repay everything)"}
              </button>
            </div>
            {last && <ServerResultView r={last} />}
          </section>
        </div>
      </div>

      <h2>Live timeline</h2>
      {runs.length === 0 ? (
        <p className="muted">Press <strong>Repay</strong> or <strong>Race</strong> to follow one refill across Base → Lasna → Base.</p>
      ) : (
        runs.map((r) => <Timeline key={r.originTx} originTx={r.originTx} label={r.label} startedAt={r.at} />)
      )}

      <div className="notice small">
        <strong>Demo simplifications:</strong> DemoPool has the same functions and events as Aave V3, but borrowing needs
        no collateral (only the demo borrower may borrow) and there's no interest. FirstOut's contracts depend only on
        the Aave V3 interface. It's a race: FirstOut doesn't create liquidity.
      </div>
    </div>
  );
}

function ServerResultView({ r }: { r: ServerResult }) {
  if (r.error) return <div className="notice err small">{r.error}</div>;
  return (
    <div className="notice small">
      {r.winner && <div><strong>Race winner: {r.winner}.</strong></div>}
      {r.note && <div>{r.note}</div>}
      {r.txs?.map((t) => (
        <div key={t.hash}>
          {t.status === "success" ? "✓" : "✗"} {t.label} · <a href={explorer.baseTx(t.hash)} target="_blank" rel="noreferrer" className="mono">{short(t.hash)}</a>
        </div>
      ))}
    </div>
  );
}
