import { useState } from "react";
import { explorer, short } from "../config.ts";

export type RevenueData = {
  exits: { block: number; tx: string; agent: string; owner: string; amount: string }[];
  callbacks: { count: number; measured: number; gasUsed: string; ethPaid: string; avgGas: number | null };
};

const usd = (raw: string) => Number(raw) / 1e6;
const money = (v: number, d = 2) => v.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const compact = (v: number) =>
  v >= 1e6 ? `$${(v / 1e6).toFixed(2)}M` : v >= 1e3 ? `$${(v / 1e3).toFixed(1)}K` : `$${money(v)}`;

/** Real cash that came back during freezes, from the README's incident research. Used only as the base for
 *  "what the fee would earn at that scale"; FirstOut did not run in these incidents. */
const INCIDENTS = [
  { name: "USD1 / Dolomite, Nov 2026", base: 26_000_000, note: "$26M repaid in ten tranches, each drained within a minute" },
  { name: "Sky stUSDS, Nov 2026", base: 161_600_000, note: "$161.6M of assets at 100% utilization (upper bound: all of it repaid)" },
];

/** Cumulative fee across the real exits, one step per exit. Single series, so no legend; hover for the exit. */
function CumulativeChart({ points }: { points: { i: number; cum: number; amount: number; owner: string; tx: string; block: number }[] }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 640, H = 200, L = 56, R = 12, T = 12, B = 28;
  const max = Math.max(...points.map((p) => p.cum), 0.0001);
  const x = (i: number) => L + ((W - L - R) * i) / Math.max(1, points.length);
  const y = (v: number) => T + (H - T - B) * (1 - v / max);
  const path = points.reduce((d, p, k) => d + `${k === 0 ? `M${x(0)},${y(0)}` : ""} H${x(p.i)} V${y(p.cum)}`, "");
  const ticks = [0, 0.5, 1].map((f) => f * max);
  const h = hover === null ? null : points[hover];
  return (
    <div className="rev-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Cumulative fee revenue across ${points.length} exits, ending at ${money(max)} dUSDC`} onMouseLeave={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" />
            <text x={L - 8} y={y(t) + 4} textAnchor="end" className="axis">{money(t)}</text>
          </g>
        ))}
        <text x={L} y={H - 8} className="axis">exit 1</text>
        <text x={W - R} y={H - 8} textAnchor="end" className="axis">exit {points.length}</text>
        <path d={path} className="line" />
        {h && (
          <>
            <line x1={x(h.i)} x2={x(h.i)} y1={T} y2={H - B} className="cross" />
            <circle cx={x(h.i)} cy={y(h.cum)} r={5} className="dot" />
          </>
        )}
        {points.map((p, k) => (
          <rect key={p.tx + k} x={x(p.i - 1)} y={T} width={Math.max(1, x(p.i) - x(p.i - 1))} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(k)} />
        ))}
      </svg>
      {h && (
        <div className="rev-tip" style={{ left: `${(x(h.i) / W) * 100}%` }}>
          <strong>Exit {h.i}</strong> · block {h.block}
          <br />
          {money(h.amount)} dUSDC exited by {short(h.owner)}
          <br />
          Fee total so far: <strong>{money(h.cum, 4)}</strong>
        </div>
      )}
    </div>
  );
}

export function Revenue({ data }: { data: RevenueData }) {
  const [bps, setBps] = useState(10); // 0.10% success fee
  const rate = bps / 10_000;
  const volume = data.exits.reduce((a, e) => a + usd(e.amount), 0);
  const revenue = volume * rate;
  const n = data.exits.length;

  let cum = 0;
  const points = data.exits.map((e, k) => {
    const amount = usd(e.amount);
    cum += amount * rate;
    return { i: k + 1, cum, amount, owner: e.owner, tx: e.tx, block: e.block };
  });

  const byOwner = new Map<string, { volume: number; exits: number }>();
  for (const e of data.exits) {
    const r = byOwner.get(e.owner) ?? { volume: 0, exits: 0 };
    r.volume += usd(e.amount);
    r.exits += 1;
    byOwner.set(e.owner, r);
  }
  const owners = [...byOwner.entries()].sort((a, b) => b[1].volume - a[1].volume);
  const maxOwner = Math.max(1, ...owners.map(([, r]) => r.volume * rate));
  const eth = Number(data.callbacks.ethPaid);

  return (
    <section className="section-rule">
      <h2>Revenue · testnet demo</h2>
      <div className="msg">
        <strong>Testnet result:</strong> {n} real exits moved <strong>{money(volume, 0)} dUSDC</strong> to lenders. At a{" "}
        {(bps / 100).toFixed(2)}% success fee, that's <strong>{money(revenue)} dUSDC of revenue</strong>. dUSDC is a test
        token with no cash value and the contracts don't charge the fee yet, so this is what FirstOut would earn, not
        money collected. The fee is taken only from exits that actually paid a lender.
      </div>

      <div className="panel" style={{ marginTop: 16 }}>
        <div className="panel-body rev-fee">
          <label htmlFor="fee">Success fee</label>
          <input id="fee" type="range" min={5} max={100} step={5} value={bps} onChange={(e) => setBps(Number(e.target.value))} />
          <span className="mono rev-fee-v">{(bps / 100).toFixed(2)}%</span>
        </div>
      </div>

      <div className="figures" style={{ marginTop: 16 }}>
        <div className="figure"><div className="v">{money(revenue)}</div><div className="l">revenue at {(bps / 100).toFixed(2)}% on real exits (dUSDC)</div></div>
        <div className="figure"><div className="v">{money(volume, 0)}</div><div className="l">fee base: dUSDC exited in {n} successful exits</div></div>
        <div className="figure"><div className="v">{n ? money(revenue / n, 3) : "—"}</div><div className="l">average fee per exit</div></div>
        <div className="figure"><div className="v">{eth.toFixed(6)}</div><div className="l">ETH of callback gas actually paid, {data.callbacks.measured} callbacks (Base Sepolia)</div></div>
      </div>

      <div className="cols" style={{ marginTop: 24 }}>
        <div className="panel">
          <div className="panel-head"><h3>Fee revenue over time</h3><span className="mono small muted">cumulative dUSDC · per exit</span></div>
          <div className="panel-body">{n ? <CumulativeChart points={points} /> : <p className="muted">No exits yet.</p>}</div>
        </div>
        <div className="panel">
          <div className="panel-head"><h3>Revenue by lender</h3><span className="mono small muted">dUSDC</span></div>
          <div className="panel-body">
            <div className="bars" role="list">
              {owners.map(([o, r]) => (
                <div key={o} className="bar-row2" role="listitem" title={`${o}: ${money(r.volume)} dUSDC exited in ${r.exits} exits → fee ${money(r.volume * rate, 4)}`}>
                  <span className="bar-label"><a href={explorer.baseAddr(o)} target="_blank" rel="noreferrer">{short(o)}</a></span>
                  <div className="bar-track"><div className="bar-fill exit" style={{ width: `${((r.volume * rate) / maxOwner) * 100}%` }} /></div>
                  <span className="bar-value num">{money(r.volume * rate)}<span className="muted"> · {r.exits} exits</span></span>
                </div>
              ))}
            </div>
            <p className="small muted" style={{ marginBottom: 0 }}>Lenders pay only on exits that paid them.</p>
          </div>
        </div>
      </div>

      <div className="cols" style={{ marginTop: 24 }}>
        <div className="panel">
          <div className="panel-head"><h3>Unit economics</h3><span className="mono small muted">measured on testnet</span></div>
          <div className="panel-body">
            <dl className="kv">
              <dt>Callbacks delivered</dt><dd>{data.callbacks.count}</dd>
              <dt>Average callback gas</dt><dd>{data.callbacks.avgGas?.toLocaleString("en-US") ?? "—"}</dd>
              <dt>Callback gas paid (Base)</dt><dd>{eth.toFixed(6)} ETH</dd>
              <dt>Average per callback</dt><dd>{data.callbacks.measured ? (eth / data.callbacks.measured).toFixed(8) : "—"} ETH</dd>
              <dt>Exits per callback</dt><dd>{data.callbacks.count ? (n / data.callbacks.count).toFixed(2) : "—"}</dd>
            </dl>
            <p className="small muted" style={{ marginBottom: 0 }}>
              Cost is per refill, not per lender: one callback serves up to 10 agents. Revenue grows with the cash exited.
              So the margin is widest exactly when a pool is frozen and lenders need it most. The Reactive side also burns
              lREACT for each <code>react()</code>, not priced here.
            </p>
          </div>
        </div>
        <div className="panel">
          <div className="panel-head"><h3>At incident scale</h3><span className="mono small muted">illustration, not earnings</span></div>
          <div className="panel-body">
            <table className="data">
              <thead><tr><th>If armed lenders had exited</th><th>Cash</th><th>Fee at {(bps / 100).toFixed(2)}%</th></tr></thead>
              <tbody>
                {INCIDENTS.map((i) => (
                  <tr key={i.name} title={i.note}>
                    <td style={{ whiteSpace: "normal" }}>{i.name}<div className="muted small">{i.note}</div></td>
                    <td>{compact(i.base)}</td>
                    <td><strong>{compact(i.base * rate)}</strong></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="small muted" style={{ marginBottom: 0 }}>
              FirstOut didn't run in these incidents. The cash figures come from the sources in the README's
              "Previous incidents" section.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
