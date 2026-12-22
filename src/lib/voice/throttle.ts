// Per-process sliding-window throttle for the voice route. This is a best-effort
// local limit; serverless instances do not share it. Provider rate limits still
// apply. Document this limitation in README and the route notes.

export class SlidingWindowLimiter {
  private readonly hits = new Map<string, number[]>();
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly maxKeys: number;

  constructor(options: { limit: number; windowMs: number; maxKeys?: number }) {
    this.limit = options.limit;
    this.windowMs = options.windowMs;
    this.maxKeys = options.maxKeys ?? 5000;
  }

  check(key: string, now = Date.now()): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
    const cutoff = now - this.windowMs;
    const existing = (this.hits.get(key) ?? []).filter((time) => time > cutoff);
    if (existing.length >= this.limit) {
      const oldest = existing[0] ?? now;
      const retryAfter = Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
      this.hits.set(key, existing);
      return { allowed: false, retryAfterSeconds: retryAfter };
    }
    existing.push(now);
    this.hits.set(key, existing);
    if (this.hits.size > this.maxKeys) {
      for (const [entryKey, times] of this.hits) {
        if (times.length === 0 || times[times.length - 1] <= cutoff) this.hits.delete(entryKey);
        if (this.hits.size <= this.maxKeys) break;
      }
    }
    return { allowed: true };
  }
}
