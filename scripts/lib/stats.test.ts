import { test } from "node:test";
import assert from "node:assert/strict";
import { histogram, percentile, summarize } from "./stats.ts";

test("percentile uses nearest rank", () => {
  const v = [5, 1, 4, 2, 3, 6, 7, 8, 9, 10];
  assert.equal(percentile(v, 50), 5);
  assert.equal(percentile(v, 95), 10);
  assert.equal(percentile(v, 0), 1);
  assert.equal(percentile([2], 95), 2);
});

test("percentile rejects bad input", () => {
  assert.throws(() => percentile([], 50));
  assert.throws(() => percentile([1], 101));
});

test("summarize", () => {
  const s = summarize([1, 1, 2, 2, 2]);
  assert.deepEqual([s.n, s.p50, s.p95, s.max, s.min], [5, 2, 2, 2, 1]);
  assert.equal(s.mean, 1.6);
});

test("histogram buckets", () => {
  const h = histogram([0.8, 1.0, 1.2, 1.9, 2.0], 1);
  assert.deepEqual(h, [
    { from: 0, to: 1, count: 1 },
    { from: 1, to: 2, count: 3 },
    { from: 2, to: 3, count: 1 },
  ]);
});
