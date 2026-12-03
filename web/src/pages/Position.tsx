import { Link } from "react-router-dom";
import { useAccount } from "wagmi";
import { Gauge } from "../components/Gauge.tsx";
import { ConnectButton } from "../components/Layout.tsx";
import { addresses, explorer, fmtUsd, short } from "../config.ts";
import { useMe, usePool } from "../hooks.ts";

export function Position() {
  const { isConnected } = useAccount();
  const pool = usePool();
  const me = useMe();
  const util = pool.utilizationBps;
  return (
    <div className="page">
      <h1>My position</h1>
      <div className="grid2">
        <div className="card center">
          <Gauge bps={util} />
          <dl className="kv">
            <dt>Available cash</dt>
            <dd>{pool.cash === undefined ? "…" : `${fmtUsd(pool.cash)} dUSDC`}</dd>
            <dt>Borrowed</dt>
            <dd>{pool.debt === undefined ? "…" : `${fmtUsd(pool.debt)} dUSDC`}</dd>
            <dt>Total supplied</dt>
            <dd>{pool.supply === undefined ? "…" : `${fmtUsd(pool.supply)} daUSDC`}</dd>
          </dl>
          <p className="muted small">
            DemoPool <a href={explorer.baseAddr(addresses.pool)} target="_blank" rel="noreferrer" className="mono">{short(addresses.pool)}</a>.
            It uses the Aave V3 interface and updates live.
          </p>
        </div>

        <div className="card">
          <h2>Your wallet</h2>
          {!isConnected ? (
            <>
              <p>Connect a Base Sepolia wallet to see your aUSDC and your FirstOut agent.</p>
              <ConnectButton />
            </>
          ) : (
            <>
              <dl className="kv">
                <dt>Your aUSDC (lent)</dt>
                <dd className="big">{me.aUsdc === undefined ? "…" : `${fmtUsd(me.aUsdc)} daUSDC`}</dd>
                <dt>Your dUSDC (in wallet)</dt>
                <dd>{me.usdc === undefined ? "…" : `${fmtUsd(me.usdc)} dUSDC`}</dd>
                <dt>Could you withdraw now?</dt>
                <dd>
                  {pool.cash === undefined || me.aUsdc === undefined
                    ? "…"
                    : me.aUsdc === 0n
                      ? "Nothing supplied"
                      : pool.cash >= me.aUsdc
                        ? "Yes, all of it"
                        : pool.cash === 0n
                          ? <span className="err">No: the pool has no cash</span>
                          : <span className="warn-text">Only {fmtUsd(pool.cash)} of {fmtUsd(me.aUsdc)}</span>}
                </dd>
              </dl>
              <h3>FirstOut agent</h3>
              {me.agent ? (
                <dl className="kv">
                  <dt>Agent</dt>
                  <dd><a className="mono" href={explorer.baseAddr(me.agent)} target="_blank" rel="noreferrer">{short(me.agent)}</a></dd>
                  <dt>Status</dt>
                  <dd>
                    {me.armed === undefined ? "…" : me.armed && me.rules && Number(me.rules.expiry) * 1000 > Date.now()
                      ? <span className="ok">Armed</span>
                      : <span className="warn-text">Not armed</span>}
                  </dd>
                  <dt>Approved to agent</dt>
                  <dd>{me.allowance === undefined ? "…" : me.allowance > 10n ** 30n ? "Unlimited" : `${fmtUsd(me.allowance)} daUSDC`}</dd>
                  <dt>Exited by FirstOut so far</dt>
                  <dd>{me.exitedTotal === undefined ? "…" : `${fmtUsd(me.exitedTotal)} dUSDC`}</dd>
                </dl>
              ) : (
                <p>
                  No agent yet. <Link to="/arm">Arm FirstOut →</Link>
                </p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
