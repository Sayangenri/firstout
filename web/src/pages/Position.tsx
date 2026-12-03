import { Link, useSearchParams } from "react-router-dom";
import { useAccount } from "wagmi";
import { UtilBar } from "../components/Gauge.tsx";
import { ConnectButton } from "../components/Layout.tsx";
import { addresses, explorer, fmtUsd, short } from "../config.ts";
import { useMe, usePool } from "../hooks.ts";
import { AgentActivity } from "../components/AgentActivity.tsx";

export function Position() {
  const { isConnected } = useAccount();
  const pool = usePool();
  const me = useMe();
  const armedNow = me.armed && me.rules && Number(me.rules.expiry) * 1000 > Date.now();
  const [params] = useSearchParams();
  const inspect = params.get("agent");
  const shownAgent = me.agent ?? (inspect && /^0x[0-9a-fA-F]{40}$/.test(inspect) ? inspect : undefined);

  return (
    <>
      <p className="kicker">Position</p>
      <h1>Can you get out right now?</h1>
      <p className="lead">The pool's state and your exposure, read live from Base Sepolia.</p>

      <div className="cols">
        <section className="panel">
          <div className="panel-head"><h2>Demo pool</h2><a className="mono small" href={explorer.baseAddr(addresses.pool)} target="_blank" rel="noreferrer">{short(addresses.pool)} ↗</a></div>
          <div className="panel-body">
            <UtilBar bps={pool.utilizationBps} />
            <dl className="kv" style={{ marginTop: 18 }}>
              <dt>Cash available</dt><dd>{pool.cash === undefined ? "—" : `${fmtUsd(pool.cash)} dUSDC`}</dd>
              <dt>Borrowed</dt><dd>{pool.debt === undefined ? "—" : `${fmtUsd(pool.debt)} dUSDC`}</dd>
              <dt>Total supplied</dt><dd>{pool.supply === undefined ? "—" : `${fmtUsd(pool.supply)} daUSDC`}</dd>
            </dl>
          </div>
        </section>

        <section className="panel">
          <div className="panel-head"><h2>You</h2></div>
          <div className="panel-body">
            {!isConnected ? (
              <>
                <p>Connect a Base Sepolia wallet to see your position and your FirstOut agent.</p>
                <ConnectButton />
              </>
            ) : (
              <>
                <dl className="kv">
                  <dt>Lent (daUSDC)</dt><dd>{me.aUsdc === undefined ? "—" : fmtUsd(me.aUsdc)}</dd>
                  <dt>In wallet (dUSDC)</dt><dd>{me.usdc === undefined ? "—" : fmtUsd(me.usdc)}</dd>
                  <dt>Withdrawable now</dt>
                  <dd className="text">
                    {pool.cash === undefined || me.aUsdc === undefined ? "—"
                      : me.aUsdc === 0n ? "Nothing lent"
                      : pool.cash >= me.aUsdc ? <span className="t-exit">All of it</span>
                      : pool.cash === 0n ? <span className="t-alarm">Nothing. The pool is empty</span>
                      : <span className="t-amber">{fmtUsd(pool.cash)} of {fmtUsd(me.aUsdc)}</span>}
                  </dd>
                </dl>
                <h3 style={{ marginTop: 22 }}>FirstOut agent</h3>
                {me.agent ? (
                  <dl className="kv">
                    <dt>Agent</dt><dd><a href={explorer.baseAddr(me.agent)} target="_blank" rel="noreferrer">{short(me.agent)} ↗</a></dd>
                    <dt>Status</dt><dd className="text">{me.armed === undefined ? "—" : armedNow ? <span className="tag exit">Armed</span> : <span className="tag amber">Not armed</span>}</dd>
                    <dt>Approved to agent</dt><dd>{me.allowance === undefined ? "—" : me.allowance > 10n ** 30n ? "unlimited" : fmtUsd(me.allowance)}</dd>
                    <dt>Exited by FirstOut</dt><dd>{me.exitedTotal === undefined ? "—" : `${fmtUsd(me.exitedTotal)} dUSDC`}</dd>
                  </dl>
                ) : (
                  <p>No agent yet. <Link to="/arm">Arm FirstOut →</Link></p>
                )}
              </>
            )}
          </div>
        </section>
      </div>
      {shownAgent && <AgentActivity agent={shownAgent} />}
    </>
  );
}
