import { VOICE_LIMITS } from '@codehop/shared'
import { describe, expect, it } from 'vitest'
import { recordingError, toPeaks } from './voice'

describe('toPeaks', () => {
  it('has one digit per bar, relative to the loudest', () => {
    const levels = Array.from({ length: 400 }, (_, i) => (i < 200 ? 0.1 : 0.2))
    const peaks = toPeaks(levels)
    expect(peaks).toHaveLength(VOICE_LIMITS.peaks)
    expect(peaks).toBe('8'.repeat(20) + 'f'.repeat(20))
  })

  it('stretches a recording with fewer samples than bars', () => {
    expect(toPeaks([0.5, 1])).toBe('8'.repeat(20) + 'f'.repeat(20))
  })

  it('is empty for silence or no measurements', () => {
    expect(toPeaks([])).toBe('')
    expect(toPeaks([0, 0, 0])).toBe('')
  })
})

it('recordingError tells a refusal from a missing microphone', () => {
  expect(recordingError(new DOMException('', 'NotAllowedError'))).toContain('Allow it')
  expect(recordingError(new DOMException('', 'NotFoundError'))).toContain('No microphone')
  expect(recordingError(new Error('x'))).toContain('couldn’t be started')
})
