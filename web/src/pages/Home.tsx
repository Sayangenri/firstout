import { Link } from "react-router-dom";
import { useApi } from "../hooks.ts";

type EvidenceSummary = { summary: { delivered: number; total: number; timestamp: { p50: number; p95: number }; blocks: { p50: number; p95: number } } | null };

export function Home() {
  const ev = useApi<EvidenceSummary>("/api/evidence");
  const s = ev.data?.summary;
  return (
    <div className="page home">
      <section className="hero">
        <h1>Get your deposit out of a frozen lending pool the second money comes back.</h1>
        <div className="problem">
          <p>
            <strong>USD1 / Dolomite, Nov 2026:</strong> $105M of lender deposits stuck against $0.60 of cash. Repaid
            refills were gone within a minute. One 2.1M refill was taken in 24 seconds.
          </p>
          <p>
            <strong>Aave / KelpDAO, Apr 2026:</strong> WETH reserves on 5 chains froze at 100% utilization. Bots took
            every small repayment first.
          </p>
        </div>
        <p className="solution">
          <strong>FirstOut</strong> watches the pool from a Reactive contract and withdraws your money to <em>your own
          wallet</em> about 1 second after cash returns. No bot, no server in the path, and it never holds your funds.
        </p>
        <div className="cta">
          <Link className="btn primary big" to="/demo">Try the demo</Link>
          <a className="btn big" href="#how">How it works</a>
        </div>
        {s && (
          <p className="stat-line">
            Measured live on testnet: <strong>{s.delivered}/{s.total}</strong> loops delivered · latency{" "}
            <strong>p50 {s.timestamp.p50} s</strong> · p95 {s.timestamp.p95} s (block timestamps) ·{" "}
            <Link to="/evidence">see every transaction →</Link>
          </p>
        )}
      </section>

      <section id="how" className="how">
        <h2>How it works</h2>
        <ol className="flow">
          <li>
            <span className="chain base">Base</span>
            <strong>A borrower repays.</strong> Cash returns to a pool frozen at 100%. The pool emits Aave's{" "}
            <code>Repay</code> event.
          </li>
          <li>
            <span className="chain lasna">Lasna</span>
            <strong>FirstOutReactive reacts.</strong> The network delivers the event to <code>react()</code>. It picks
            the armed agents and requests <em>one</em> callback.
          </li>
          <li>
            <span className="chain base">Base</span>
            <strong>The Router runs every agent.</strong> Each <code>ExitAgent</code> pulls your approved aUSDC and calls{" "}
            <code>pool.withdraw(asset, amount, you)</code>.
          </li>
          <li>
            <span className="chain wallet">You</span>
            <strong>USDC lands in your wallet</strong> in the same transaction, about 1–2 seconds after the repay.
          </li>
        </ol>
        <div className="grid2">
          <div className="card">
            <h3>Why Reactive</h3>
            <ul>
              <li>No keeper bot or server to run, fund or trust: one on-chain contract watches the pool and dispatches.</li>
              <li>Event → action in about 1 s (Reactive Omni), with one callback per refill for every armed lender.</li>
            </ul>
          </div>
          <div className="card">
            <h3>Honest limits</h3>
            <ul>
              <li>It's a race. FirstOut doesn't create liquidity; it gives small lenders the speed whales already have.</li>
              <li>For <strong>lenders only</strong>. aTokens used as collateral can't be moved.</li>
              <li>The demo pool has the Aave V3 interface but simplifies borrowing (no collateral, no interest).</li>
              <li>Testnet only.</li>
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
