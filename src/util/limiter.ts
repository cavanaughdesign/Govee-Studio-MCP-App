export interface LimiterMetrics {
  capacity: number;
  tokens: number;
  refillRatePerSec: number;
  totalAcquired: number;
  totalWaitedMs: number;
}

export class TokenBucketLimiter {
  private capacity: number;
  private tokens: number;
  private refillRatePerSec: number;
  private last: number;
  private totalAcquired = 0;
  private totalWaitedMs = 0;

  constructor(rps = 5, burst?: number) {
    this.refillRatePerSec = Math.max(0.1, rps);
    this.capacity = Math.max(1, burst ?? rps);
    this.tokens = this.capacity;
    this.last = Date.now();
  }

  private refill(): void {
    const now = Date.now();
    const elapsed = (now - this.last) / 1000;
    this.last = now;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillRatePerSec);
  }

  async take(signal?: AbortSignal): Promise<void> {
    const start = Date.now();
    while (true) {
      if (signal?.aborted) {
        throw new Error("Rate limiter wait aborted");
      }
      this.refill();
      if (this.tokens >= 1) {
        this.tokens -= 1;
        this.totalAcquired += 1;
        this.totalWaitedMs += Date.now() - start;
        return;
      }
      await new Promise((r) => setTimeout(r, 50));
    }
  }

  getMetrics(): LimiterMetrics {
    this.refill();
    return {
      capacity: this.capacity,
      tokens: Number(this.tokens.toFixed(2)),
      refillRatePerSec: this.refillRatePerSec,
      totalAcquired: this.totalAcquired,
      totalWaitedMs: this.totalWaitedMs,
    };
  }
}
