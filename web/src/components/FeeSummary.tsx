import { useApi } from "../hooks.ts";

/** FirstOut's success fee: a share of each exit, charged only when an agent actually pays a lender. */
export const FEE_BPS = 10;
const pct = `${(FEE_BPS / 100).toFixed(2)}%`;

type Mainnet = { deployed: false } | { deployed: true; totals: { exitedUsdc: string }; protocols: { callbacks: { successfulExits: number } }[] };
type Testnet = { revenue: { exits: { amount: string }[] } };

const fmt = (v: number, d: number) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Fees at the top of Analytics, mainnet and testnet side by side, each computed from that network's real exits. */
export function FeeSummary() {
  const m = useApi<Mainnet>("/api/mainnet", 20_000).data;
  const t = useApi<Testnet>("/api/analytics", 10_000).data;

  const mVol = m && m.deployed ? Number(m.totals.exitedUsdc) / 1e6 : null;
  const mExits = m && m.deployed ? m.protocols.reduce((a, p) => a + p.callbacks.successfulExits, 0) : null;
  const tVol = t ? t.revenue.exits.reduce((a, e) => a + Number(e.amount) / 1e6, 0) : null;
  const tExits = t ? t.revenue.exits.length : null;
  const fee = (v: number) => (v * FEE_BPS) / 10_000;

  return (
    <section className="fee-summary" aria-label="Fees earned">
      <div className="fee-card">
        <div className="fee-net">Mainnet · Base · real USDC</div>
        <div className="fee-v">{mVol === null ? "—" : `$${fmt(fee(mVol), 4)}`}</div>
        <div className="fee-l">
          fees earned at <strong>{pct}</strong> on {mVol === null ? "—" : fmt(mVol, 2)} USDC exited in {mExits ?? "—"} real exits
        </div>
      </div>
      <div className="fee-card">
        <div className="fee-net">Testnet · Base Sepolia · dUSDC</div>
        <div className="fee-v">{tVol === null ? "—" : `${fmt(fee(tVol), 2)} dUSDC`}</div>
        <div className="fee-l">
          fees earned at <strong>{pct}</strong> on {tVol === null ? "—" : fmt(tVol, 0)} dUSDC exited in {tExits ?? "—"} real exits
        </div>
      </div>
      <p className="fee-note small muted">
        Fee: <strong>{pct} of each exit</strong>, on mainnet and testnet, taken only when an agent actually gets a lender's money
        out. The figures apply that rate to the real exits on each network. The deployed contracts send 100% to the lender
        today; the fee goes on-chain after the audit.
      </p>
    </section>
  );
}
