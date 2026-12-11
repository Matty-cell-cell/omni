/**
 * In-process token-bucket rate limiter.
 * Buckets refill continuously; `take` returns how long to wait when empty.
 * With several API instances behind a load balancer, put sticky sessions in
 * front or swap this for a shared store (see docs/ARCHITECTURE.md).
 */
interface Bucket {
  tokens: number;
  updated: number;
}

export interface LimitRule {
  /** Burst size. */
  capacity: number;
  /** Milliseconds to refill the whole bucket. */
  windowMs: number;
}

export class RateLimiter {
  private buckets = new Map<string, Bucket>();
  private sweep: NodeJS.Timeout;

  constructor() {
    this.sweep = setInterval(() => this.cleanup(), 60_000);
    this.sweep.unref();
  }

  /** Returns 0 when allowed, otherwise milliseconds until a token is available. */
  take(key: string, rule: LimitRule, cost = 1): number {
    const now = Date.now();
    const rate = rule.capacity / rule.windowMs;
    let b = this.buckets.get(key);
    if (!b) {
      b = { tokens: rule.capacity, updated: now };
      this.buckets.set(key, b);
    } else {
      b.tokens = Math.min(rule.capacity, b.tokens + (now - b.updated) * rate);
      b.updated = now;
    }
    if (b.tokens >= cost) {
      b.tokens -= cost;
      return 0;
    }
    return Math.ceil((cost - b.tokens) / rate);
  }

  reset(prefix?: string) {
    if (!prefix) this.buckets.clear();
    else for (const k of this.buckets.keys()) if (k.startsWith(prefix)) this.buckets.delete(k);
  }

  private cleanup() {
    const cutoff = Date.now() - 60 * 60_000;
    for (const [k, b] of this.buckets) if (b.updated < cutoff) this.buckets.delete(k);
  }

  close() {
    clearInterval(this.sweep);
  }
}

export const Limits = {
  login: { capacity: 8, windowMs: 10 * 60_000 },
  loginPerIp: { capacity: 30, windowMs: 10 * 60_000 },
  register: { capacity: 5, windowMs: 60 * 60_000 },
  passwordReset: { capacity: 3, windowMs: 60 * 60_000 },
  refresh: { capacity: 30, windowMs: 60_000 },
  messageBurst: { capacity: 8, windowMs: 8_000 },
  messageChannel: { capacity: 5, windowMs: 4_000 },
  typing: { capacity: 6, windowMs: 10_000 },
  reaction: { capacity: 20, windowMs: 10_000 },
  upload: { capacity: 30, windowMs: 60_000 },
  friendRequest: { capacity: 15, windowMs: 10 * 60_000 },
  dmOpen: { capacity: 20, windowMs: 10 * 60_000 },
  serverCreate: { capacity: 10, windowMs: 60 * 60_000 },
  inviteJoin: { capacity: 15, windowMs: 10 * 60_000 },
  report: { capacity: 10, windowMs: 10 * 60_000 },
  search: { capacity: 20, windowMs: 60_000 },
  general: { capacity: 120, windowMs: 60_000 },
} as const satisfies Record<string, LimitRule>;
