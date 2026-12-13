import type { RateLimitConfig } from './config'

/** Sliding-window rate limiter keyed by an arbitrary string (IP, socket id, …). */
export class RateLimiter {
  private readonly hits = new Map<string, number[]>()

  constructor(
    private readonly config: RateLimitConfig,
    private readonly now: () => number = Date.now,
  ) {}

  /** Whether `key` has used up its budget (does not record a hit). */
  isLimited(key: string): boolean {
    return this.recent(key).length >= this.config.limit
  }

  /** Records a hit for `key`. */
  hit(key: string): void {
    const list = this.recent(key)
    list.push(this.now())
    this.hits.set(key, list)
  }

  /** Records a hit if under the limit. Returns false (and records nothing) if limited. */
  tryHit(key: string): boolean {
    if (this.isLimited(key)) return false
    this.hit(key)
    return true
  }

  /** Drops keys with no recent hits. Call periodically to bound memory. */
  sweep(): void {
    for (const key of [...this.hits.keys()]) {
      if (this.recent(key).length === 0) this.hits.delete(key)
    }
  }

  private recent(key: string): number[] {
    const cutoff = this.now() - this.config.windowMs
    const list = (this.hits.get(key) ?? []).filter((t) => t > cutoff)
    if (list.length === 0) this.hits.delete(key)
    else this.hits.set(key, list)
    return list
  }
}
