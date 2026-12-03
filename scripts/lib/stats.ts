// Small, dependency-free statistics helpers for latency evidence.

/** Nearest-rank percentile (p in [0,100]) of a non-empty list. */
export function percentile(values: number[], p: number): number {
  if (values.length === 0) throw new Error("percentile of empty list");
  if (p < 0 || p > 100) throw new Error("p must be in [0,100]");
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1];
}

export function summarize(values: number[]) {
  return {
    n: values.length,
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    max: Math.max(...values),
    min: Math.min(...values),
    mean: values.reduce((a, b) => a + b, 0) / values.length,
  };
}

/** Histogram buckets of width `step` starting at 0: returns [{ from, to, count }]. */
export function histogram(values: number[], step: number) {
  const max = Math.max(...values);
  const buckets: { from: number; to: number; count: number }[] = [];
  for (let from = 0; from <= max; from += step) {
    const to = from + step;
    buckets.push({ from, to, count: values.filter((v) => v >= from && v < to).length });
  }
  return buckets;
}
