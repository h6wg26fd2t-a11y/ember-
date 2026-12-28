// Zero-dependency fixed-window rate limiter with bounded memory and explicit timer cleanup.

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSec: number;
}

export interface FixedWindowRateLimiterOptions {
  max: number;
  windowMs: number;
  maxKeys?: number;
}

interface Bucket {
  count: number;
  resetAt: number;
}

export class FixedWindowRateLimiter {
  public readonly max: number;
  public readonly windowMs: number;
  private readonly maxKeys: number;
  private readonly buckets = new Map<string, Bucket>();
  private readonly sweepTimer: ReturnType<typeof setInterval>;

  constructor(options: FixedWindowRateLimiterOptions) {
    this.max = Math.max(1, Math.floor(options.max));
    this.windowMs = Math.max(100, Math.floor(options.windowMs));
    this.maxKeys = Math.max(100, Math.floor(options.maxKeys ?? 10_000));

    const sweepIntervalMs = Math.min(Math.max(this.windowMs, 10_000), 60_000);
    this.sweepTimer = setInterval(() => this.sweepExpired(), sweepIntervalMs);
    this.sweepTimer.unref?.();
  }

  public check(key: string, now = Date.now()): RateLimitResult {
    const existing = this.buckets.get(key);
    let bucket: Bucket;

    if (!existing || existing.resetAt <= now) {
      if (!existing && this.buckets.size >= this.maxKeys) {
        this.sweepExpired(now);
        if (this.buckets.size >= this.maxKeys) {
          const oldestKey = this.buckets.keys().next().value;
          if (oldestKey !== undefined) this.buckets.delete(oldestKey);
        }
      }
      bucket = { count: 1, resetAt: now + this.windowMs };
      this.buckets.set(key, bucket);
    } else {
      existing.count += 1;
      bucket = existing;
    }

    const allowed = bucket.count <= this.max;
    const remaining = Math.max(0, this.max - bucket.count);
    const retryAfterSec = allowed ? 0 : Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
    return {
      allowed,
      limit: this.max,
      remaining,
      resetAt: bucket.resetAt,
      retryAfterSec,
    };
  }

  public delete(key: string): void {
    this.buckets.delete(key);
  }

  public sweepExpired(now = Date.now()): void {
    for (const [key, bucket] of this.buckets.entries()) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }

  public dispose(): void {
    clearInterval(this.sweepTimer);
    this.buckets.clear();
  }
}

export function setRateLimitHeaders(
  res: { setHeader: (name: string, value: string) => void },
  result: RateLimitResult
): void {
  res.setHeader('RateLimit-Limit', String(result.limit));
  res.setHeader('RateLimit-Remaining', String(result.remaining));
  res.setHeader('RateLimit-Reset', String(Math.ceil(result.resetAt / 1000)));
  if (!result.allowed) {
    res.setHeader('Retry-After', String(result.retryAfterSec));
  }
}

export class RateLimiterRegistry {
  private readonly limiters: FixedWindowRateLimiter[] = [];

  public create(options: FixedWindowRateLimiterOptions): FixedWindowRateLimiter {
    const limiter = new FixedWindowRateLimiter(options);
    this.limiters.push(limiter);
    return limiter;
  }

  public disposeAll(): void {
    for (const limiter of this.limiters) {
      limiter.dispose();
    }
    this.limiters.length = 0;
  }
}
