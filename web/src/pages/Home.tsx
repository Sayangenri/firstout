import { Link } from "react-router-dom";
import { useApi } from "../hooks.ts";
import { ProtocolStrip } from "../components/ProtocolLogo.tsx";
import { MainnetProof } from "../components/MainnetProof.tsx";

type EvidenceSummary = {
  summary: { delivered: number; total: number; timestamp: { p50: number; p95: number }; blocks: { p50: number; p95: number } } | null;
};

export function Home() {
  const ev = useApi<EvidenceSummary>("/api/evidence");
  const s = ev.data?.summary;
  return (
    <>
      <section className="hero">
        <div>
          <p className="kicker">Emergency exit for lenders · Reactive Network</p>
          <h1>When a lending pool freezes, the first wallet out gets paid.</h1>
          <p className="lead">
            When cash comes back into a frozen pool, FirstOut withdraws your deposit to your own wallet about one
            second later. No bot to run, and it never holds your funds.
          </p>
          <div className="cta">
            <Link className="btn exit big" to="/try">Try it live <span className="arrow">→</span></Link>
            <a className="btn big" href="#how">How it works</a>
          </div>
          <p className="small muted" style={{ margin: "22px 0 8px" }}>Live on mainnet for</p>
          <ProtocolStrip />
        </div>
        <aside className="ledger" aria-label="Recent incidents">
          <div className="ledger-row">
            <div className="kicker">USD1 / Dolomite · Nov 2026</div>
            <div className="ledger-big">$105.41M <span className="muted">vs</span> $0.60</div>
            <div className="ledger-cap">Lender deposits against available cash. A 2.1M refill was gone in 24 seconds.</div>
          </div>
          <div className="ledger-row">
            <div className="kicker">Aave / KelpDAO · Apr 2026</div>
            <div className="ledger-big">5 chains</div>
            <div className="ledger-cap">WETH reserves at 100% utilization. Every small repayment went to the fastest bot.</div>
          </div>
          <div className="ledger-row">
            <div className="kicker">The pattern</div>
            <div className="ledger-cap">Pool freezes → small refills arrive → bots take them in seconds → retail is last.</div>
          </div>
        </aside>
      </section>

      <MainnetProof />

      <section className="section-rule">
        <h2>Measured on testnet</h2>
        <div className="figures">
          <div className="figure"><div className="v">{s ? `${s.delivered}/${s.total}` : "—"}</div><div className="l">live loops delivered</div></div>
          <div className="figure"><div className="v">{s ? `${s.timestamp.p50}s` : "—"}</div><div className="l">median, repay → exit (block timestamps)</div></div>
          <div className="figure"><div className="v">{s ? `${s.timestamp.p95}s` : "—"}</div><div className="l">95th percentile</div></div>
          <div className="figure"><div className="v">{s ? `${s.blocks.p50.toFixed(1)}s` : "—"}</div><div className="l">median by block count (200 ms blocks)</div></div>
        </div>
        <p className="small muted">
          Every transaction is linked on the <Link to="/evidence">evidence page</Link>.
        </p>
      </section>

      <section id="how" className="section-rule">
        <h2>How it works</h2>
        <ol className="flow">
          <li>
            <div className="n"><span>01</span><span className="tag">Base</span></div>
            <strong>A borrower repays</strong>
            Cash returns to a pool stuck at 100%. The pool emits Aave's <code>Repay</code> event.
          </li>
          <li>
            <div className="n"><span>02</span><span className="tag">Lasna</span></div>
            <strong>FirstOutReactive reacts</strong>
            Reactive Network delivers the event to <code>react()</code>. It picks the armed agents and requests one callback.
          </li>
          <li>
            <div className="n"><span>03</span><span className="tag">Base</span></div>
            <strong>Your agent withdraws</strong>
            The Router calls each <code>ExitAgent</code>. It pulls your approved aUSDC and calls <code>pool.withdraw(…, you)</code>.
          </li>
          <li>
            <div className="n"><span>04</span><span className="tag">You</span></div>
            <strong>Money in your wallet</strong>
            In the same transaction, about 1–2 seconds after the repay.
          </li>
        </ol>
      </section>

      <section className="section-rule cols">
        <div>
          <h2>Why Reactive</h2>
          <ul className="plain-list">
            <li>One on-chain contract watches the pool and dispatches. There's no keeper bot or server to run, fund or trust.</li>
            <li>One callback per refill serves every armed lender, and the lead rotates so nobody is always first.</li>
            <li>Filtering happens in the network: events for other reserves never reach the contract and cost nothing.</li>
          </ul>
        </div>
        <div>
          <h2>What it isn't</h2>
          <ul className="plain-list">
            <li><strong>Not new liquidity.</strong> It's a race. FirstOut gives small lenders the speed bots already have.</li>
            <li><strong>Not for borrowers.</strong> aTokens backing a loan can't be moved.</li>
            <li><strong>Not custodial.</strong> Your aUSDC stays in your wallet until the exit pays you.</li>
            <li><strong>Not audited.</strong> The demo pool has Aave V3's interface, but borrowing has no collateral and there's no interest. The mainnet agents on Aave V3, Compound V3 and Morpho Blue hold no money.</li>
          </ul>
        </div>
      </section>
    </>
  );
}
