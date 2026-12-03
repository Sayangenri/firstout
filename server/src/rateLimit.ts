// Per-IP rate limit plus a global cooldown, for the demo's write actions.

export type Decision = { ok: true } | { ok: false; retryAfterS: number; reason: "ip" | "global" };

export class RateLimiter {
  private lastByIp = new Map<string, number>();
  private lastGlobal = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly perIpMs: number,
    private readonly globalMs: number,
    private readonly now: () => number = Date.now,
  ) {}

  check(ip: string): Decision {
    const t = this.now();
    const ipLast = this.lastByIp.get(ip);
    if (ipLast !== undefined && t - ipLast < this.perIpMs) {
      return { ok: false, retryAfterS: Math.ceil((this.perIpMs - (t - ipLast)) / 1000), reason: "ip" };
    }
    if (t - this.lastGlobal < this.globalMs) {
      return { ok: false, retryAfterS: Math.ceil((this.globalMs - (t - this.lastGlobal)) / 1000), reason: "global" };
    }
    this.lastByIp.set(ip, t);
    this.lastGlobal = t;
    if (this.lastByIp.size > 10_000) this.prune(t);
    return { ok: true };
  }

  private prune(t: number) {
    for (const [ip, last] of this.lastByIp) if (t - last >= this.perIpMs) this.lastByIp.delete(ip);
  }
}

/** Serializes async jobs (one borrower key → one nonce sequence). */
export class Mutex {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(job: () => Promise<T>): Promise<T> {
    const next = this.tail.then(job, job);
    this.tail = next.catch(() => undefined);
    return next;
  }
}
