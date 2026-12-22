import { describe, expect, it } from 'vitest'
import { loadEmoji, parseEmoji, searchEmoji } from './emoji'

describe('emoji data', () => {
  it('has every group, with a name for each emoji and no duplicates', async () => {
    const groups = await loadEmoji()
    expect(groups.map((g) => g.name)).toEqual([
      'Smileys',
      'People',
      'Animals and nature',
      'Food and drink',
      'Travel and places',
      'Activities',
      'Objects',
      'Symbols',
      'Flags',
    ])
    const all = groups.flatMap((g) => g.emojis)
    expect(all.length).toBeGreaterThan(1800)
    expect(all.every((e) => e.emoji !== '' && e.label !== '')).toBe(true)
    expect(new Set(all.map((e) => e.emoji)).size).toBe(all.length)
  })

  it('finds emoji by name and by meaning', async () => {
    const groups = await loadEmoji()
    const find = (q: string) => searchEmoji(groups, q).map((e) => e.emoji)
    expect(find('thumbs up')).toContain('👍️')
    expect(find('ROCKET')[0]).toBe('🚀')
    expect(find('laugh')).toContain('😂')
    expect(find('flag india')).toContain('🇮🇳')
    expect(find('zzzzqq')).toEqual([])
    expect(find('  ')).toEqual([])
  })
})

it('names come before other words', () => {
  const groups = parseEmoji('# A\n1\tparty\tcake\n2\tcake\tparty\n')
  expect(searchEmoji(groups, 'cake').map((e) => e.emoji)).toEqual(['2', '1'])
})
