import { describe, expect, it } from 'vitest'
import { blockIndexForLine } from './sourceLines'

describe('blockIndexForLine', () => {
  it('picks the last block that starts at or above the line', () => {
    expect(blockIndexForLine([1, 4, 9], 5)).toBe(1)
    expect(blockIndexForLine([1, 4, 9], 1)).toBe(0)
    expect(blockIndexForLine([1, 4, 9], 100)).toBe(2)
  })

  it('falls back to the first block', () => {
    expect(blockIndexForLine([3], 1)).toBe(0)
    expect(blockIndexForLine([], 5)).toBe(0)
  })
})
