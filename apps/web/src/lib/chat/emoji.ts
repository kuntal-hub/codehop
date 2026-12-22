import { local } from '../storage'

/*
 * The emoji picker's data: components/chat/emoji.txt, made from emojibase (MIT, see
 * public/third-party-licenses.txt). It is part of the app and loads when the picker first opens.
 */

export interface Emoji {
  emoji: string
  label: string
  /** Other words it is found by. */
  tags: string
}

export interface EmojiGroup {
  name: string
  emojis: Emoji[]
}

/** `# Group` lines, each followed by its emoji: the character, its name and more words, by tabs. */
export function parseEmoji(text: string): EmojiGroup[] {
  const groups: EmojiGroup[] = []
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('# ')) {
      groups.push({ name: line.slice(2), emojis: [] })
      continue
    }
    const [emoji, label, tags = ''] = line.split('\t')
    if (emoji !== undefined && label !== undefined) {
      groups.at(-1)?.emojis.push({ emoji, label, tags })
    }
  }
  return groups
}

let loaded: EmojiGroup[] | undefined

export async function loadEmoji(): Promise<EmojiGroup[]> {
  loaded ??= parseEmoji((await import('@/components/chat/emoji.txt?raw')).default)
  return loaded
}

/** Emoji with a word starting with each word of `query`; those named like it come first. */
export function searchEmoji(groups: EmojiGroup[], query: string): Emoji[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const matches = (text: string) => {
    const inText = text.split(/[^\p{L}\p{N}+]+/u)
    return words.every((w) => inText.some((t) => t.startsWith(w)))
  }
  const named: Emoji[] = []
  const tagged: Emoji[] = []
  for (const { emojis } of groups) {
    for (const e of emojis) {
      if (matches(e.label)) named.push(e)
      else if (matches(`${e.label} ${e.tags}`)) tagged.push(e)
    }
  }
  return [...named, ...tagged]
}

const RECENT_KEY = 'recentEmoji'
const MAX_RECENT = 24

/** Emoji this browser used last, newest first. */
export function loadRecentEmoji(): string[] {
  try {
    const saved: unknown = JSON.parse(local.get(RECENT_KEY) ?? '[]')
    if (!Array.isArray(saved)) return []
    return saved
      .filter((e): e is string => typeof e === 'string' && e.length > 0 && e.length <= 32)
      .slice(0, MAX_RECENT)
  } catch {
    return []
  }
}

export function noteEmojiUsed(emoji: string): void {
  const next = [emoji, ...loadRecentEmoji().filter((e) => e !== emoji)].slice(0, MAX_RECENT)
  local.set(RECENT_KEY, JSON.stringify(next))
}
