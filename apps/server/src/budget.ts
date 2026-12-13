/**
 * Server-wide budget for user content held in memory: chat text (UTF-8 bytes) and tab text
 * (UTF-16 length, a cheap stand-in that is exact for ASCII). Render's free tier has 512 MB of RAM
 * and a room can hold up to 50 MB of chat plus 10 MB of tabs, so once the budget is used up the
 * server refuses anything that adds content; existing content is never touched.
 */
export class ContentBudget {
  private used = 0

  constructor(readonly limitBytes: number) {}

  get usedBytes(): number {
    return this.used
  }

  /** Whether `bytes` more would still fit. Shrinking always fits. */
  fits(bytes: number): boolean {
    return bytes <= 0 || this.used + bytes <= this.limitBytes
  }

  /** Records content added (positive) or freed (negative). */
  add(bytes: number): void {
    this.used = Math.max(0, this.used + bytes)
  }

  reset(): void {
    this.used = 0
  }
}

export const SERVER_FULL_MESSAGE =
  'The server is full right now, so nothing new can be added. Try again later.'
