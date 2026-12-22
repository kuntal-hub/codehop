import { formatRoomCode } from '@codehop/shared'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react'
import { useNavigate } from 'react-router'
import { Codicon } from '@/components/Codicon'
import { Tooltip } from '@/components/ui/tooltip'
import { signalTyping } from '@/lib/chat/chatActions'
import { isWritingReply, replyNumbers } from '@/lib/chat/replyNumbers'
import { currentRegistry } from '@/lib/terminal/commands'
import { commonPrefix, complete } from '@/lib/terminal/parse'
import {
  answerQuestion,
  interrupt,
  promptInfo,
  runLine,
  sendLiveInput,
} from '@/lib/terminal/runner'
import { welcome } from '@/lib/terminal/sessions'
import type { Candidate, PromptInfo } from '@/lib/terminal/types'
import { useMediaQuery } from '@/lib/useMediaQuery'
import { cn } from '@/lib/utils'
import { useChat } from '@/store/chat'
import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'
import { useTabs } from '@/store/tabs'
import { useWorkspace } from '@/store/workspace'
import {
  appendLines,
  clearLines,
  fillPrompt,
  openFind,
  setActiveSession,
  setReplyPins,
  useTerminal,
} from '@/store/terminal'
import { LinksContext, type TerminalLinks } from './links'
import { HighlightedInput, LineView, PromptLabel, SegView } from './TerminalOutput'

interface Menu {
  candidates: Candidate[]
  /** Where the completed word starts in `base`, and where it ended before completing. */
  from: number
  to: number
  /** The input when the menu opened; cycling rewrites the word in it. */
  base: string
  /** Highlighted candidate, -1 before the first cycle. */
  index: number
}

const MAX_MENU = 60

/** What the prompt shows; re-renders when the name, role or active tab changes. */
function usePromptInfo(): PromptInfo {
  const user = usePrefs((s) => s.displayName ?? 'you')
  const code = useRoom((s) => s.info?.code)
  const host = useRoom((s) => s.info?.viewerRole === 'host')
  const solo = useWorkspace((s) => s.mode === 'solo')
  const tab = useTabs((s) => s.tabs.find((t) => t.id === s.activeId)?.title ?? null)
  const room = solo ? 'solo' : code !== undefined ? formatRoomCode(code) : 'codehop'
  return { user, room, tab, host }
}

/**
 * One terminal session: its output and prompt. Every session stays mounted (keeping what was
 * typed, the scroll position and any open find), and only the shown split is visible.
 */
export function SessionPane({
  id,
  panelShown,
  visible,
  active,
  split,
}: {
  id: string
  /** The terminal panel is open. */
  panelShown: boolean
  /** This session is on screen (in the shown split). */
  visible: boolean
  /** This session has the focus. */
  active: boolean
  /** Shown beside other sessions: draws its name above the output. */
  split: boolean
}) {
  const navigate = useNavigate()
  const lines = useTerminal((s) => s.sessions[id]?.lines ?? EMPTY)
  const busy = useTerminal((s) => s.sessions[id]?.busy ?? false)
  const question = useTerminal((s) => s.sessions[id]?.question ?? null)
  // The live chat is reading what is typed: the prompt sends messages instead of running commands.
  const live = useTerminal((s) => s.sessions[id]?.live ?? false)
  const name = useTerminal((s) => s.sessions[id]?.name ?? '')
  const history = useTerminal((s) => s.history)
  const focusRequest = useTerminal((s) => s.focusRequest)
  const coarse = useMediaQuery('(pointer: coarse)')
  const prompt = usePromptInfo()

  const [value, setValue] = useState('')
  const [menu, setMenu] = useState<Menu | null>(null)
  const [histIndex, setHistIndex] = useState<number | null>(null)
  const [draft, setDraft] = useState('')
  const [caretAtEnd, setCaretAtEnd] = useState(true)
  const [findOpen, setFindOpen] = useState(false)
  const [findSeed, setFindSeed] = useState({ text: '', n: 0 })
  const inputRef = useRef<HTMLInputElement>(null)
  const overlayRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const logRef = useRef<HTMLDivElement>(null)
  const stick = useRef(true)
  const pendingCaret = useRef<number | null>(null)

  useEffect(() => {
    welcome(id)
  }, [id])

  const links = useMemo<TerminalLinks>(
    () => ({
      run: (line) => {
        stick.current = true
        setActiveSession(id)
        void runLine(id, line, (to) => void navigate(to))
      },
      fill: (text) => {
        setActiveSession(id)
        fillPrompt(id, text)
      },
      session: id,
      reply: (n) => {
        setActiveSession(id)
        const chatting = useTerminal.getState().sessions[id]?.live === true
        fillPrompt(id, `${chatting ? '/' : ''}reply ${String(n)} `)
      },
    }),
    [id, navigate],
  )

  // Focus when this session is shown and something asks for it.
  useEffect(() => {
    if (panelShown && visible && active) inputRef.current?.focus({ preventScroll: true })
  }, [focusRequest, panelShown, visible, active])

  // A clicked `fill` link (or `terminal find`) addressed to this session.
  useEffect(
    () =>
      useTerminal.subscribe((s, prev) => {
        if (s.fill !== null && s.fill.id === id) {
          const text = s.fill.text
          useTerminal.setState({ fill: null })
          setValue(text)
          setMenu(null)
          setHistIndex(null)
          setCaretAtEnd(true)
          pendingCaret.current = text.length
        }
        if (s.findRequest !== prev.findRequest && s.findRequest?.id === id) {
          setFindSeed({ text: s.findRequest.text, n: s.findRequest.n })
          setFindOpen(true)
        }
      }),
    [id],
  )

  // The reply numbers hold still while a reply is typed, so a message arriving meanwhile can't
  // make it answer the wrong one.
  const replying = question === null && isWritingReply(value)
  useLayoutEffect(() => {
    if (!replying) return
    const { messages, clearedAt } = useChat.getState()
    setReplyPins(id, replyNumbers(messages, clearedAt))
    return () => {
      setReplyPins(id, null)
    }
  }, [id, replying])

  // Keep the newest output in view, unless the user scrolled up to read.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el && stick.current) el.scrollTop = el.scrollHeight
  })

  // Caret placement after programmatic edits; keep the highlight layer scrolled with the input.
  useLayoutEffect(() => {
    const input = inputRef.current
    if (!input) return
    if (pendingCaret.current !== null) {
      input.setSelectionRange(pendingCaret.current, pendingCaret.current)
      pendingCaret.current = null
    }
    if (overlayRef.current) overlayRef.current.scrollLeft = input.scrollLeft
  })

  function syncOverlay() {
    const input = inputRef.current
    if (!input) return
    if (overlayRef.current) overlayRef.current.scrollLeft = input.scrollLeft
    setCaretAtEnd(
      input.selectionStart === input.value.length && input.selectionEnd === input.value.length,
    )
  }

  /** Grey text after the caret: the latest matching command from history, else the only completion. */
  const ghost = useMemo(() => {
    if (question !== null || busy || menu !== null || value === '' || !caretAtEnd) return ''
    const fromHistory = history.findLast((h) => h.startsWith(value) && h !== value)
    if (fromHistory !== undefined) return fromHistory.slice(value.length)
    if (/\s$/.test(value)) return ''
    const c = complete(currentRegistry(), value)
    const word = value.slice(c.from)
    const only = c.candidates.length === 1 ? c.candidates[0] : undefined
    if (
      only &&
      only.value.toLowerCase().startsWith(word.toLowerCase()) &&
      only.value.length > word.length
    ) {
      return only.value.slice(word.length)
    }
    return ''
  }, [value, history, menu, question, busy, caretAtEnd])

  function setInput(next: string, caret = next.length) {
    setValue(next)
    setCaretAtEnd(caret === next.length)
    pendingCaret.current = caret
  }

  function submit() {
    const line = value
    setValue('')
    setMenu(null)
    setHistIndex(null)
    stick.current = true
    if (question !== null) {
      answerQuestion(id, line)
      return
    }
    if (live) {
      sendLiveInput(id, line)
      return
    }
    void runLine(id, line, (to) => void navigate(to))
  }

  function applyCandidate(m: Menu, index: number) {
    const c = m.candidates[index]
    if (!c) return
    const head = m.base.slice(0, m.from) + c.value
    setInput(head + m.base.slice(m.to), head.length)
    setMenu({ ...m, index })
  }

  function onTab(backwards: boolean) {
    if (busy) return
    if (menu && menu.candidates.length > 0) {
      const n = Math.min(menu.candidates.length, MAX_MENU)
      const next =
        menu.index < 0 ? (backwards ? n - 1 : 0) : (menu.index + (backwards ? n - 1 : 1)) % n
      applyCandidate(menu, next)
      return
    }
    const input = inputRef.current
    const caret = input?.selectionStart ?? value.length
    const before = value.slice(0, caret)
    const after = value.slice(caret)
    const c = complete(currentRegistry(), before)
    if (c.candidates.length === 0) return
    const only = c.candidates.length === 1 ? c.candidates[0] : undefined
    if (only) {
      const head = before.slice(0, c.from) + only.value + ' '
      setInput(head + after.replace(/^\s+/, ''), head.length)
      setMenu(null)
      return
    }
    const prefix = commonPrefix(c.candidates.map((x) => x.value))
    const word = before.slice(c.from)
    const head = prefix.length > word.length ? before.slice(0, c.from) + prefix : before
    const base = head + after
    setInput(base, head.length)
    stick.current = true
    setMenu({ candidates: c.candidates, from: c.from, to: head.length, base, index: -1 })
  }

  function historyStep(dir: -1 | 1) {
    // The history holds commands: they would be sent as messages in the live chat.
    if (busy) return
    const prefix = histIndex === null ? value : draft
    if (histIndex === null) setDraft(value)
    let i = histIndex ?? history.length
    for (;;) {
      i += dir
      if (i < 0) return
      if (i >= history.length) {
        setHistIndex(null)
        setInput(prefix)
        return
      }
      const h = history[i] ?? ''
      if (h.startsWith(prefix) && h !== value) {
        setHistIndex(i)
        setInput(h)
        return
      }
    }
  }

  function cancelLine() {
    if (busy || question !== null) {
      interrupt(id)
    } else {
      appendLines(id, [
        {
          kind: 'echo',
          prompt: promptInfo(),
          input: value,
          status: 'cancelled',
          interrupted: true,
        },
      ])
    }
    setValue('')
    setMenu(null)
    setHistIndex(null)
    stick.current = true
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing) return
    const ctrl = e.ctrlKey && !e.metaKey && !e.altKey
    const input = e.currentTarget
    const hasSelection = input.selectionStart !== input.selectionEnd
    const key = e.key.toLowerCase()

    if (ctrl && !e.shiftKey && key === 'c') {
      // With text selected (in the prompt or the output), Ctrl+C copies as usual.
      if (hasSelection || (window.getSelection()?.toString() ?? '') !== '') return
      e.preventDefault()
      cancelLine()
      return
    }
    // While a command runs, only Ctrl+C (and the panel's shortcuts) do anything, unless it reads
    // what is typed.
    if (busy && question === null && !live) {
      if (e.key.length === 1 || ['Enter', 'Backspace', 'Delete', 'Tab'].includes(e.key)) {
        e.preventDefault()
      }
      return
    }
    if (ctrl && !e.shiftKey && key === 'l') {
      e.preventDefault()
      clearLines(id)
      return
    }
    if (ctrl && !e.shiftKey && key === 'u') {
      e.preventDefault()
      const caret = input.selectionStart ?? 0
      setInput(value.slice(caret), 0)
      setMenu(null)
      return
    }
    switch (e.key) {
      case 'Enter':
        e.preventDefault()
        submit()
        return
      case 'Tab':
        if (question !== null || e.ctrlKey || e.altKey || e.metaKey) return
        e.preventDefault()
        onTab(e.shiftKey)
        return
      case 'ArrowUp':
      case 'ArrowDown':
        if (question !== null || e.altKey || e.ctrlKey || e.metaKey) return
        e.preventDefault()
        setMenu(null)
        historyStep(e.key === 'ArrowUp' ? -1 : 1)
        return
      case 'ArrowRight':
      case 'End':
        if (ghost !== '' && caretAtEnd && !e.shiftKey) {
          e.preventDefault()
          setInput(value + ghost)
        }
        return
      case 'Escape':
        if (menu) setMenu(null)
        else if (value !== '') setInput('')
        return
    }
  }

  const busyHidden = busy && question === null && !live
  const menuShown = menu ? menu.candidates.slice(0, MAX_MENU) : []

  return (
    <LinksContext value={links}>
      <div
        className={cn('relative min-h-0 min-w-0 flex-1 flex-col', visible ? 'flex' : 'hidden')}
        data-testid="terminal-pane"
        data-session={id}
        data-active={active || undefined}
        onPointerDown={() => {
          if (!active) setActiveSession(id, false)
        }}
      >
        {split && (
          <div
            className={cn(
              'flex h-[22px] shrink-0 items-center gap-1.5 px-3 text-[11px] select-none',
              active ? 'text-fg-strong' : 'text-muted',
            )}
          >
            <span className={cn('size-1.5 rounded-full', active ? 'bg-focus' : 'bg-transparent')} />
            <span className="truncate">{name}</span>
          </div>
        )}
        {findOpen && (
          <FindWidget
            key={findSeed.n}
            seed={findSeed.text}
            logRef={logRef}
            scrollRef={scrollRef}
            lines={lines}
            onScrolled={() => {
              stick.current = false
            }}
            onClose={() => {
              setFindOpen(false)
              inputRef.current?.focus({ preventScroll: true })
            }}
          />
        )}
        <div
          ref={scrollRef}
          className="term @container min-h-0 flex-1 overflow-y-auto px-3 pb-3"
          data-testid="terminal-output"
          onScroll={(e) => {
            const el = e.currentTarget
            stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24
          }}
          onMouseUp={() => {
            // Clicking the terminal focuses the prompt, unless the user is selecting output to copy.
            if ((window.getSelection()?.toString() ?? '') === '')
              inputRef.current?.focus({ preventScroll: true })
          }}
        >
          <div
            ref={logRef}
            role="log"
            aria-live={active ? 'polite' : 'off'}
            aria-label={`${name} output`}
          >
            {lines.map((l) => (
              <LineView key={l.id} line={l} />
            ))}
          </div>

          <div
            className={cn(
              'term-prompt-row mt-1 flex',
              busyHidden && 'h-0 overflow-hidden opacity-0',
            )}
            data-testid="terminal-prompt-row"
          >
            <span className="w-4 shrink-0" />
            {question !== null ? (
              <span className="shrink-0 whitespace-pre" data-testid="terminal-question">
                {question.map((s, i) => (
                  <SegView key={i} seg={s} />
                ))}
                <span className="term-muted"> [y/N] </span>
              </span>
            ) : live ? (
              <span className="shrink-0 whitespace-pre" data-testid="terminal-live-prompt">
                <span className="term-magenta font-bold">chat</span>
                <span className="term-muted"> › </span>
              </span>
            ) : (
              <PromptLabel info={prompt} />
            )}
            <div className="relative min-w-0 flex-1">
              <div
                ref={overlayRef}
                aria-hidden
                className="pointer-events-none absolute inset-0 overflow-hidden whitespace-pre"
              >
                {question !== null || live ? value : <HighlightedInput text={value} live />}
                {live && question === null && value === '' && (
                  <span className="term-muted">Message the room…</span>
                )}
                <span className="term-muted">{ghost}</span>
              </div>
              <input
                ref={inputRef}
                value={value}
                onChange={(e) => {
                  const el = e.target
                  setValue(el.value)
                  setCaretAtEnd(el.selectionStart === el.value.length)
                  setMenu(null)
                  setHistIndex(null)
                  if (live && question === null && el.value.trim() !== '' && el.value[0] !== '/')
                    signalTyping()
                }}
                onFocus={() => {
                  if (!useTerminal.getState().sessions[id]) return
                  if (useTerminal.getState().activeId !== id) setActiveSession(id, false)
                }}
                onKeyDown={onKeyDown}
                onKeyUp={syncOverlay}
                onSelect={syncOverlay}
                onScroll={syncOverlay}
                aria-label={
                  question !== null
                    ? 'Answer y or n'
                    : live
                      ? `${name}: chat message`
                      : `${name}: command`
                }
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint={question !== null ? 'done' : live ? 'send' : 'go'}
                data-testid="terminal-input"
                className="term-input relative w-full p-0"
              />
            </div>
          </div>

          {menu && (
            <ul
              className="mt-1 ml-4 grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-x-4"
              data-testid="terminal-completions"
              aria-label="Completions"
            >
              {menuShown.map((c, i) => (
                <li key={c.value}>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault()
                    }}
                    onClick={() => {
                      const m = menu
                      const head = m.base.slice(0, m.from) + c.value + ' '
                      setInput(head + m.base.slice(m.to).replace(/^\s+/, ''), head.length)
                      setMenu(null)
                      inputRef.current?.focus()
                    }}
                    className={cn(
                      'flex w-full min-w-0 items-baseline gap-2 rounded-[3px] px-1 text-left',
                      i === menu.index ? 'bg-focus text-white' : 'hover:bg-list-hover',
                    )}
                  >
                    <span className={cn('shrink-0', i !== menu.index && 'term-cyan')}>
                      {c.value}
                    </span>
                    {c.hint !== undefined && c.hint !== '' && (
                      <span
                        className={cn('truncate text-[11px]', i !== menu.index && 'term-muted')}
                      >
                        {c.hint}
                      </span>
                    )}
                  </button>
                </li>
              ))}
              {menu.candidates.length > MAX_MENU && (
                <li className="term-muted px-1">
                  … {menu.candidates.length - MAX_MENU} more, type to narrow
                </li>
              )}
            </ul>
          )}
        </div>
        {coarse && active && (
          <KeyBar
            onTab={() => {
              onTab(false)
              inputRef.current?.focus()
            }}
            onHistory={(dir) => {
              historyStep(dir)
              inputRef.current?.focus()
            }}
            onCancel={cancelLine}
            onClear={() => {
              clearLines(id)
            }}
            onFind={() => {
              openFind(id)
            }}
          />
        )}
      </div>
    </LinksContext>
  )
}

const EMPTY: never[] = []

// ---------------------------------------------------------------------------
// Find in the output
// ---------------------------------------------------------------------------

const HIGHLIGHT = 'term-find'
const HIGHLIGHT_CURRENT = 'term-find-current'
const MAX_MATCHES = 2000

function highlights(): HighlightRegistry | null {
  return typeof CSS !== 'undefined' && 'highlights' in CSS ? CSS.highlights : null
}

function FindWidget({
  seed,
  logRef,
  scrollRef,
  lines,
  onScrolled,
  onClose,
}: {
  seed: string
  logRef: RefObject<HTMLDivElement | null>
  scrollRef: RefObject<HTMLDivElement | null>
  /** Output lines: matches are looked for again when they change. */
  lines: unknown
  onScrolled: () => void
  onClose: () => void
}) {
  const [query, setQuery] = useState(seed)
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [matches, setMatches] = useState<Range[]>([])
  const [current, setCurrent] = useState(-1)
  const inputRef = useRef<HTMLInputElement>(null)
  /** The search that `current` belongs to: a new search starts at the newest match. */
  const searched = useRef('')

  useEffect(() => {
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [])

  useEffect(() => {
    const root = logRef.current
    if (!root || query === '') {
      setMatches([])
      setCurrent(-1)
      return
    }
    const needle = caseSensitive ? query : query.toLowerCase()
    const found: Range[] = []
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let n = walker.nextNode(); n && found.length < MAX_MATCHES; n = walker.nextNode()) {
      const raw = n.nodeValue ?? ''
      const text = caseSensitive ? raw : raw.toLowerCase()
      for (
        let i = text.indexOf(needle);
        i !== -1 && found.length < MAX_MATCHES;
        i = text.indexOf(needle, i + needle.length)
      ) {
        const r = document.createRange()
        r.setStart(n, i)
        r.setEnd(n, i + needle.length)
        found.push(r)
      }
    }
    setMatches(found)
    const key = `${query}\u0000${String(caseSensitive)}`
    if (searched.current !== key) {
      searched.current = key
      setCurrent(found.length - 1)
      reveal(found[found.length - 1])
    } else {
      setCurrent((c) => Math.min(c, found.length - 1))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `lines` re-runs the search on new output
  }, [query, caseSensitive, lines, logRef])

  useEffect(() => {
    const registry = highlights()
    if (!registry) return
    if (matches.length === 0) {
      registry.delete(HIGHLIGHT)
      registry.delete(HIGHLIGHT_CURRENT)
      return
    }
    registry.set(HIGHLIGHT, new Highlight(...matches))
    const cur = matches[current]
    if (cur) {
      const h = new Highlight(cur)
      h.priority = 1
      registry.set(HIGHLIGHT_CURRENT, h)
    } else {
      registry.delete(HIGHLIGHT_CURRENT)
    }
  }, [matches, current])

  useEffect(
    () => () => {
      highlights()?.delete(HIGHLIGHT)
      highlights()?.delete(HIGHLIGHT_CURRENT)
    },
    [],
  )

  function reveal(range: Range | undefined) {
    const box = scrollRef.current
    if (!range || !box) return
    const r = range.getBoundingClientRect()
    const b = box.getBoundingClientRect()
    if (r.top < b.top || r.bottom > b.bottom) {
      box.scrollTop += r.top - b.top - b.height / 2
      onScrolled()
    }
  }

  function step(dir: 1 | -1) {
    if (matches.length === 0) return
    const next = (current + dir + matches.length) % matches.length
    setCurrent(next)
    reveal(matches[next])
  }

  const count =
    query === ''
      ? ''
      : matches.length === 0
        ? 'No results'
        : `${String(current + 1)} of ${String(matches.length)}${matches.length >= MAX_MATCHES ? '+' : ''}`

  return (
    <div
      className="bg-widget border-widget-border absolute top-1 right-4 z-10 flex items-center gap-1 rounded-[4px] border p-1 shadow-md"
      data-testid="terminal-find"
      role="search"
    >
      <div className="bg-input border-input-border focus-within:border-focus flex h-[24px] items-center rounded-[2px] border">
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              step(e.shiftKey ? 1 : -1)
            } else if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              onClose()
            }
          }}
          placeholder="Find"
          aria-label="Find in the terminal"
          data-testid="terminal-find-input"
          className="text-input-fg placeholder:text-placeholder w-40 bg-transparent px-1.5 text-[13px] outline-none [@media(pointer:coarse)]:w-28 [@media(pointer:coarse)]:text-base"
        />
        <Tooltip content="Match case" side="bottom">
          <button
            type="button"
            aria-label="Match case"
            aria-pressed={caseSensitive}
            onClick={() => {
              setCaseSensitive((v) => !v)
              inputRef.current?.focus()
            }}
            className={cn(
              'mr-0.5 flex size-[18px] items-center justify-center rounded-[3px]',
              caseSensitive
                ? 'bg-focus/30 text-fg-strong ring-focus ring-1'
                : 'hover:bg-list-hover',
            )}
          >
            <Codicon name="case-sensitive" className="text-[14px]!" />
          </button>
        </Tooltip>
      </div>
      <span
        className={cn(
          'min-w-16 px-1 text-[12px] whitespace-nowrap',
          matches.length === 0 && query !== '' ? 'text-error' : 'text-muted',
        )}
        aria-live="polite"
        data-testid="terminal-find-count"
      >
        {count}
      </span>
      <FindButton
        icon="arrow-up"
        label="Previous match (Enter)"
        disabled={matches.length === 0}
        onClick={() => {
          step(-1)
        }}
      />
      <FindButton
        icon="arrow-down"
        label="Next match (Shift+Enter)"
        disabled={matches.length === 0}
        onClick={() => {
          step(1)
        }}
      />
      <FindButton
        icon="close"
        label="Close (Escape)"
        onClick={onClose}
        testId="terminal-find-close"
      />
    </div>
  )
}

function FindButton({
  icon,
  label,
  onClick,
  disabled = false,
  testId,
}: {
  icon: string
  label: string
  onClick: () => void
  disabled?: boolean
  testId?: string
}) {
  return (
    <Tooltip content={label} side="bottom">
      <button
        type="button"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        data-testid={testId}
        className="hover:bg-list-hover flex size-[22px] items-center justify-center rounded-[3px] disabled:opacity-40 [@media(pointer:coarse)]:size-9"
      >
        <Codicon name={icon} />
      </button>
    </Tooltip>
  )
}

// ---------------------------------------------------------------------------
// Touch keys
// ---------------------------------------------------------------------------

/** Touch screens have no Tab, arrows or Ctrl: a row of keys like a mobile terminal app's. */
function KeyBar({
  onTab,
  onHistory,
  onCancel,
  onClear,
  onFind,
}: {
  onTab: () => void
  onHistory: (dir: -1 | 1) => void
  onCancel: () => void
  onClear: () => void
  onFind: () => void
}) {
  const key =
    'bg-widget border-widget-border text-fg flex h-9 min-w-11 items-center justify-center rounded-[4px] border px-3 font-mono text-sm'
  const keep = (e: { preventDefault: () => void }) => {
    e.preventDefault()
  }
  return (
    <div
      className="border-border flex shrink-0 gap-1.5 overflow-x-auto border-t px-2 py-1.5"
      data-testid="terminal-keys"
    >
      <button type="button" className={key} onMouseDown={keep} onClick={onTab}>
        Tab
      </button>
      <button
        type="button"
        className={key}
        aria-label="Previous command"
        onMouseDown={keep}
        onClick={() => {
          onHistory(-1)
        }}
      >
        ↑
      </button>
      <button
        type="button"
        className={key}
        aria-label="Next command"
        onMouseDown={keep}
        onClick={() => {
          onHistory(1)
        }}
      >
        ↓
      </button>
      <button
        type="button"
        className={key}
        aria-label="Cancel (Ctrl+C)"
        onMouseDown={keep}
        onClick={onCancel}
      >
        ^C
      </button>
      <button type="button" className={key} onMouseDown={keep} onClick={onClear}>
        clear
      </button>
      <button type="button" className={key} aria-label="Find" onMouseDown={keep} onClick={onFind}>
        <Codicon name="search" />
      </button>
    </div>
  )
}
