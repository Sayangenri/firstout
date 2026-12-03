// Utilization as a ruled bar with the 90% and 95% marks, instead of a dial.
export function UtilBar({ bps }: { bps: number | null | undefined }) {
  const pct = bps == null ? 0 : bps / 100;
  const state = pct >= 99.99 ? "frozen" : pct >= 95 ? "stressed" : "normal";
  return (
    <div className={`util ${state}`} role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Pool utilization">
      <div className="kicker">Pool utilization</div>
      <div className="util-num">{bps == null ? "—" : `${pct.toFixed(2)}%`}</div>
      <div className="util-label">
        {state === "frozen" ? (
          <span className="tag alarm">Frozen · withdrawals fail</span>
        ) : state === "stressed" ? (
          <span className="tag amber">≥ 95% · exit risk</span>
        ) : (
          <span className="tag ghost">Normal</span>
        )}
        <span className="mono small muted">live · 2 s</span>
      </div>
      <div className="util-track">
        <div className="util-fill" style={{ width: `${Math.min(pct, 100)}%` }} />
        <div className="util-mark" style={{ left: "90%" }} title="90%" />
        <div className="util-mark" style={{ left: "95%" }} title="95%" />
      </div>
      <div className="util-scale" aria-hidden="true">
        {[0, 50, 90, 100].map((v) => (
          <span key={v} style={{ left: `${v}%` }}>{v}</span>
        ))}
      </div>
    </div>
  );
}
