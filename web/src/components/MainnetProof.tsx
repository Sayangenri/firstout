import { Link } from "react-router-dom";
import { useApi } from "../hooks.ts";
import { ProtocolLogo, type ProtocolId } from "./ProtocolLogo.tsx";

type Resp =
  | { deployed: false }
  | {
      deployed: true;
      protocols: {
        id: ProtocolId;
        name: string;
        market: string;
        utilizationBps: number | null;
        callbacks: { delivered: number };
        exits: { callbackTx: string; amount: string; latencyBlocksS: number }[];
      }[];
      totals: { loops: number; latencyBlocksS: { p50: number } | null };
    };

/** Home-page proof: FirstOut on real lending markets, with real exits on every protocol. */
export function MainnetProof() {
  const q = useApi<Resp>("/api/mainnet", 30_000);
  const d = q.data;
  if (!d || !d.deployed) return null;
  const exits = d.protocols.reduce((a, p) => a + p.exits.length, 0);
  return (
    <section className="section-rule">
      <h2>Live on mainnet</h2>
      <p className="muted" style={{ marginTop: -6 }}>
        Real Aave, Compound and Morpho markets on Base, watched from Reactive mainnet. {exits} real exits, {d.totals.loops} full loops, median{" "}
        {d.totals.latencyBlocksS ? `${d.totals.latencyBlocksS.p50.toFixed(1)} s` : "—"}.
      </p>
      <div className="proof-grid">
        {d.protocols.map((p) => {
          const e = p.exits[0];
          return (
            <div key={p.id} className="proof-card">
              <div className="proof-head">
                <ProtocolLogo id={p.id} size={32} />
                <div>
                  <strong>{p.name}</strong>
                  <div className="mono small muted">{p.market} · {p.utilizationBps === null ? "—" : `${(p.utilizationBps / 100).toFixed(1)}% used`}</div>
                </div>
              </div>
              {e ? (
                <a className="proof-exit" href={`https://basescan.org/tx/${e.callbackTx}`} target="_blank" rel="noreferrer">
                  <span className="tag exit">real exit</span> {(Number(e.amount) / 1e6).toFixed(2)} USDC in {e.latencyBlocksS.toFixed(1)} s ↗
                </a>
              ) : (
                <span className="muted small">listening · no exit yet</span>
              )}
            </div>
          );
        })}
      </div>
      <p className="small muted">
        Details and every transaction: <Link to="/analytics#mainnet">Analytics → Mainnet</Link>.
      </p>
    </section>
  );
}
