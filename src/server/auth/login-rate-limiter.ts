interface RateLimitBucket {
  count: number;
  resetAtMs: number;
}

export interface LoginRateLimiterOptions {
  maxAttempts?: number;
  windowMs?: number;
  now?: () => number;
}

/**
 * Lightweight in-memory fixed-window rate limiter for login attempts.
 */
export class LoginRateLimiter {
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly buckets = new Map<string, RateLimitBucket>();

  constructor(options: LoginRateLimiterOptions = {}) {
    this.maxAttempts = options.maxAttempts ?? 10;
    this.windowMs = options.windowMs ?? 60_000;
    this.now = options.now ?? (() => Date.now());
  }

  consume(key: string): boolean {
    const nowMs = this.now();
    if (this.buckets.size > 500) {
      this.prune(nowMs);
    }

    const existing = this.buckets.get(key);
    if (!existing || nowMs >= existing.resetAtMs) {
      this.buckets.set(key, {
        count: 1,
        resetAtMs: nowMs + this.windowMs,
      });
      return true;
    }

    if (existing.count >= this.maxAttempts) {
      return false;
    }

    existing.count += 1;
    return true;
  }

  private prune(nowMs: number): void {
    for (const [key, bucket] of this.buckets.entries()) {
      if (nowMs >= bucket.resetAtMs) {
        this.buckets.delete(key);
      }
    }
  }
}
