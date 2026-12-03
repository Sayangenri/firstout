export function Gauge({ bps, label = "Pool utilization" }: { bps: number | null | undefined; label?: string }) {
  const pct = bps == null ? 0 : bps / 100;
  const level = pct >= 99.99 ? "frozen" : pct >= 95 ? "danger" : pct >= 80 ? "warn" : "ok";
  const angle = -90 + (Math.min(pct, 100) / 100) * 180;
  return (
    <div className={`gauge ${level}`} role="meter" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      <svg viewBox="0 0 200 115" width="100%">
        <path d="M 15 100 A 85 85 0 0 1 185 100" className="track" />
        <path
          d="M 15 100 A 85 85 0 0 1 185 100"
          className="fill"
          strokeDasharray={`${(Math.min(pct, 100) / 100) * 267} 267`}
        />
        <line x1="100" y1="100" x2="100" y2="30" className="needle" transform={`rotate(${angle} 100 100)`} />
        <circle cx="100" cy="100" r="5" className="hub" />
      </svg>
      <div className="gauge-value">{bps == null ? "…" : `${pct.toFixed(pct >= 99 ? 2 : 1)}%`}</div>
      <div className="gauge-label">{label}</div>
      {pct >= 95 && <div className={`badge ${level}`}>{pct >= 99.99 ? "FROZEN: withdrawals fail" : "≥ 95%: exit risk"}</div>}
    </div>
  );
}
