import { test } from "node:test";
import assert from "node:assert/strict";
import { Mutex, RateLimiter } from "./rateLimit.ts";

test("per-IP limit: one action per window", () => {
  let t = 0;
  const rl = new RateLimiter(20_000, 0, () => t);
  assert.deepEqual(rl.check("1.1.1.1"), { ok: true });
  t = 5_000;
  assert.deepEqual(rl.check("1.1.1.1"), { ok: false, retryAfterS: 15, reason: "ip" });
  assert.deepEqual(rl.check("2.2.2.2"), { ok: true }, "other IPs unaffected");
  t = 20_000;
  assert.deepEqual(rl.check("1.1.1.1"), { ok: true });
});

test("global cooldown applies across IPs", () => {
  let t = 0;
  const rl = new RateLimiter(20_000, 5_000, () => t);
  assert.equal(rl.check("a").ok, true);
  t = 1_000;
  assert.deepEqual(rl.check("b"), { ok: false, retryAfterS: 4, reason: "global" });
  t = 5_000;
  assert.equal(rl.check("b").ok, true);
});

test("a rejected request does not reset the window", () => {
  let t = 0;
  const rl = new RateLimiter(10_000, 0, () => t);
  rl.check("x");
  t = 9_000;
  assert.equal(rl.check("x").ok, false);
  t = 10_000;
  assert.equal(rl.check("x").ok, true);
});

test("mutex serializes jobs and survives failures", async () => {
  const m = new Mutex();
  const order: number[] = [];
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const a = m.run(async () => { await sleep(20); order.push(1); });
  const b = m.run(async () => { order.push(2); throw new Error("boom"); });
  const c = m.run(async () => { order.push(3); return 42; });
  await a;
  await assert.rejects(b);
  assert.equal(await c, 42);
  assert.deepEqual(order, [1, 2, 3]);
});
