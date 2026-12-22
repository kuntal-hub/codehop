import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Codicon } from '@/components/Codicon'
import {
  loadEmoji,
  loadRecentEmoji,
  noteEmojiUsed,
  searchEmoji,
  type Emoji,
  type EmojiGroup,
} from '@/lib/chat/emoji'

const COLUMNS = 8
const ROW_PX = 40
const TITLE_PX = 26

/** What stands for each group in the row of shortcuts. */
const GROUP_ICON: Partial<Record<string, string>> = {
  Recent: '🕒',
  Smileys: '😀',
  People: '👋',
  'Animals and nature': '🐻',
  'Food and drink': '🍔',
  'Travel and places': '🚗',
  Activities: '⚽',
  Objects: '💡',
  Symbols: '❤️',
  Flags: '🏁',
}

function Grid({ emojis }: { emojis: Emoji[] }) {
  return (
    <div className="grid grid-cols-8">
      {emojis.map((e) => (
        <button
          key={e.emoji}
          type="button"
          data-emoji={e.emoji}
          title={e.label}
          aria-label={e.label}
          className="emoji hover:bg-list-hover flex h-10 items-center justify-center rounded-[4px] text-[22px] leading-none"
        >
          {e.emoji}
        </button>
      ))}
    </div>
  )
}

/** Search, shortcuts to the groups, and every emoji. It stays open, to pick several. */
export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const [groups, setGroups] = useState<EmojiGroup[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [query, setQuery] = useState('')
  // As it was when the picker opened: the grid must not move under the finger.
  const [recent] = useState(loadRecentEmoji)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let shown = true
    loadEmoji().then(
      (all) => {
        if (shown) setGroups(all)
      },
      () => {
        if (shown) setFailed(true)
      },
    )
    return () => {
      shown = false
    }
  }, [])

  const byEmoji = new Map(groups?.flatMap((g) => g.emojis.map((e) => [e.emoji, e])))
  const recentEmojis = recent.flatMap((e) => byEmoji.get(e) ?? [])
  const sections: EmojiGroup[] = [
    ...(recentEmojis.length > 0 ? [{ name: 'Recent', emojis: recentEmojis }] : []),
    ...(groups ?? []),
  ]
  const searching = query.trim() !== ''
  const found = searching && groups ? searchEmoji(groups, query) : []

  const pick = (emoji: string) => {
    noteEmojiUsed(emoji)
    onPick(emoji)
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="emoji-picker">
      <div className="p-2 pb-1">
        <input
          type="search"
          value={query}
          placeholder="Search emoji"
          aria-label="Search emoji"
          data-testid="emoji-search"
          onChange={(e) => {
            setQuery(e.target.value)
            if (scroller.current) scroller.current.scrollTop = 0
          }}
          onKeyDown={(e) => {
            const first = found[0]
            if (e.key !== 'Enter' || !first) return
            e.preventDefault()
            pick(first.emoji)
          }}
          // 16px on touch screens keeps iOS from zooming in.
          className="bg-input text-input-fg border-input-border focus:border-focus placeholder:text-placeholder h-8 w-full rounded-[4px] border px-2 text-[13px] outline-none [@media(pointer:coarse)]:h-10 [@media(pointer:coarse)]:text-[16px]"
        />
      </div>
      {!searching && sections.length > 0 && (
        <div className="border-border flex border-b px-2 pb-1">
          {sections.map((g) => (
            <button
              key={g.name}
              type="button"
              title={g.name}
              aria-label={g.name}
              onClick={() => {
                const list = scroller.current
                const target = list?.querySelector<HTMLElement>(`[data-group="${g.name}"]`)
                if (list && target) list.scrollTop = target.offsetTop
              }}
              className="emoji hover:bg-list-hover flex h-8 min-w-0 flex-1 items-center justify-center rounded-[4px] text-[16px] leading-none"
            >
              {GROUP_ICON[g.name]}
            </button>
          ))}
        </div>
      )}
      <div
        ref={scroller}
        className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 pb-2"
        onClick={(e: MouseEvent) => {
          const button = (e.target as Element).closest<HTMLElement>('[data-emoji]')
          if (button?.dataset.emoji !== undefined) pick(button.dataset.emoji)
        }}
      >
        {failed ? (
          <p className="text-muted p-4 text-center text-[13px]">
            The emoji couldn’t be loaded. Check your connection and try again.
          </p>
        ) : !groups ? (
          <p className="text-muted flex justify-center p-6">
            <Codicon name="loading" className="codicon-modifier-spin" label="Loading" />
          </p>
        ) : searching ? (
          found.length > 0 ? (
            <Grid emojis={found} />
          ) : (
            <p className="text-muted p-4 text-center text-[13px]">No emoji found.</p>
          )
        ) : (
          sections.map((g) => {
            const height = TITLE_PX + Math.ceil(g.emojis.length / COLUMNS) * ROW_PX
            return (
              <section
                key={g.name}
                data-group={g.name}
                aria-label={g.name}
                // Groups out of view cost nothing to draw.
                style={{
                  contentVisibility: 'auto',
                  containIntrinsicSize: `auto ${String(height)}px`,
                }}
              >
                <h3 className="text-muted flex h-[26px] items-center text-[11px] font-semibold">
                  {g.name}
                </h3>
                <Grid emojis={g.emojis} />
              </section>
            )
          })
        )}
      </div>
    </div>
  )
}
