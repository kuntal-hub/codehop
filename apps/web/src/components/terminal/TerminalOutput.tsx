import type { ThemedToken } from 'shiki/core'
import { use, useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Codicon } from '@/components/Codicon'
import { highlight } from '@/lib/chat/highlighter'
import { replyNumbers } from '@/lib/chat/replyNumbers'
import { REGISTRY } from '@/lib/terminal/commands'
import { highlightInput } from '@/lib/terminal/highlight'
import { replyLabel } from '@/lib/terminal/sessions'
import type { Cell, CommandStatus, Line, PromptInfo, Seg, Tone } from '@/lib/terminal/types'
import { cn } from '@/lib/utils'
import { useChat } from '@/store/chat'
import { useTerminal } from '@/store/terminal'
import { LinksContext } from './links'

const TONE: Record<Tone, string> = {
  muted: 'term-muted',
  bold: 'term-bold',
  red: 'term-red',
  green: 'term-green',
  yellow: 'term-yellow',
  blue: 'term-blue',
  magenta: 'term-magenta',
  cyan: 'term-cyan',
  string: 'term-string',
}

/** The number that replies to a message now; clicking it starts the reply. */
function ReplyNumber({ messageId }: { messageId: string }) {
  const links = use(LinksContext)
  const current = useChat((s) => replyNumbers(s.messages, s.clearedAt).numberOf.get(messageId))
  const pins = useTerminal((s) => s.replyPins[links.session])
  const n = pins ? pins.numberOf.get(messageId) : current
  if (n === undefined) return replyLabel(n)
  return (
    <button
      type="button"
      // The numbers shift with every message: don't read them all out again.
      aria-live="off"
      aria-label={`Reply to message ${String(n)}`}
      title={`Reply to message ${String(n)}`}
      data-testid="terminal-reply-number"
      className="term-muted cursor-pointer whitespace-pre hover:underline"
      onClick={(e) => {
        e.stopPropagation()
        links.reply(n)
      }}
    >
      {replyLabel(n)}
    </button>
  )
}

export function SegView({ seg }: { seg: Seg }) {
  const links = use(LinksContext)
  if (typeof seg === 'string') return seg
  if (seg.replyTo !== undefined) return <ReplyNumber messageId={seg.replyTo} />
  const tone = seg.tone ? TONE[seg.tone] : undefined
  const { run, fill, action } = seg
  if (run === undefined && fill === undefined && action === undefined) {
    return <span className={tone}>{seg.text}</span>
  }
  return (
    <button
      type="button"
      title={
        seg.title ??
        (run !== undefined ? `Run: ${run}` : fill !== undefined ? 'Type it' : undefined)
      }
      className={cn('term-link', tone ?? 'term-cyan')}
      onClick={(e) => {
        e.stopPropagation()
        if (action) action()
        else if (run !== undefined) links.run(run)
        else if (fill !== undefined) links.fill(fill)
      }}
    >
      {seg.text}
    </button>
  )
}

function Segs({ segs }: { segs: Seg[] }) {
  return segs.map((s, i) => <SegView key={i} seg={s} />)
}

// ---------------------------------------------------------------------------
// Prompt and command-line highlighting
// ---------------------------------------------------------------------------

/** `ana@K7Q-4MX ~/main.py $` (`#` for the host, like root). */
export function PromptLabel({ info }: { info: PromptInfo }) {
  return (
    <span className="shrink-0 whitespace-pre" data-testid="terminal-prompt">
      <span className="term-green font-bold">
        {info.user}@{info.room}
      </span>{' '}
      <span className="term-blue font-bold">~{info.tab !== null ? `/${info.tab}` : ''}</span>
      <span className="term-muted">{info.host ? ' # ' : ' $ '}</span>
    </span>
  )
}

export function HighlightedInput({ text, live = false }: { text: string; live?: boolean }) {
  return highlightInput(REGISTRY, text, live).map((p, i) =>
    p.tone ? (
      <span key={i} className={TONE[p.tone]}>
        {p.text}
      </span>
    ) : (
      p.text
    ),
  )
}

// ---------------------------------------------------------------------------
// Lines
// ---------------------------------------------------------------------------

const MARKS: Record<CommandStatus, [icon: string, className: string, label: string]> = {
  running: ['circle-outline', 'term-muted', 'Running'],
  ok: ['circle-filled', 'term-blue opacity-60', 'Succeeded'],
  error: ['error', 'term-red', 'Failed'],
  cancelled: ['circle-slash', 'term-muted', 'Cancelled'],
}

/** VS Code's shell-integration mark: did the command succeed? */
function StatusMark({ status }: { status: CommandStatus }) {
  const [icon, className, label] = MARKS[status]
  return (
    <span className="flex w-4 shrink-0 items-start pt-[3px]" title={label}>
      <Codicon name={icon} className={cn('text-[10px]!', className)} />
    </span>
  )
}

function Indented({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('pl-4', className)}>{children}</div>
}

function CellView({ cell }: { cell: Cell }) {
  return Array.isArray(cell) ? <Segs segs={cell} /> : <SegView seg={cell} />
}

function TableView({ head, rows }: { head?: string[]; rows: Cell[][] }) {
  // Name + description tables (help, whoami) stack in narrow panes instead of squeezing.
  const stack = !head && rows.length > 0 && rows.every((r) => r.length === 2)
  const narrow = '@max-[30rem]:block'
  return (
    <Indented className="overflow-x-auto">
      <table className={cn('border-collapse', stack && narrow)}>
        {head && (
          <thead>
            <tr>
              {head.map((h, i) => (
                <th key={i} className="term-muted pr-5 text-left font-normal whitespace-pre">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody className={cn(stack && narrow)}>
          {rows.map((row, i) => (
            <tr key={i} className={cn(stack && narrow, stack && '@max-[30rem]:pb-1')}>
              {row.map((cell, j) => (
                <td
                  key={j}
                  className={cn(
                    'pr-5 align-top',
                    // The last column (descriptions) may wrap, but never below a readable width;
                    // the rest keep their shape.
                    j === row.length - 1 && row.length > 1
                      ? 'min-w-[24ch] whitespace-pre-wrap'
                      : 'whitespace-pre',
                    stack && narrow,
                    stack && j === 1 && '@max-[30rem]:pl-4 @max-[30rem]:text-[var(--term-muted)]',
                  )}
                >
                  <CellView cell={cell} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Indented>
  )
}

function useTokens(code: string, language: string): ThemedToken[][] | null {
  const [state, setState] = useState<{ code: string; tokens: ThemedToken[][] | null } | null>(null)
  useEffect(() => {
    let cancelled = false
    highlight(code, language)
      .then((tokens) => {
        if (!cancelled) setState({ code, tokens })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [code, language])
  return state?.code === code ? state.tokens : null
}

/** `cat` output: numbered lines, highlighted with the editor's colours. */
function CodeView({
  code,
  language,
  firstLine,
}: {
  code: string
  language: string
  firstLine: number
}) {
  const tokens = useTokens(code, language)
  const plain = code.split('\n')
  const width = String(firstLine + plain.length - 1).length
  return (
    <Indented className="overflow-x-auto">
      <pre className="font-mono" data-testid="terminal-code">
        {plain.map((text, i) => (
          <div key={i} className="flex">
            <span
              className="term-muted shrink-0 pr-4 text-right select-none"
              style={{ minWidth: `${String(width)}ch` }}
            >
              {firstLine + i}
            </span>
            <code className="text-editor-fg">
              {tokens?.[i]
                ? tokens[i].map((t, j) => (
                    <span key={j} className="shiki-tok" style={t.htmlStyle as CSSProperties}>
                      {t.content}
                    </span>
                  ))
                : text || ' '}
            </code>
          </div>
        ))}
      </pre>
    </Indented>
  )
}

export function LineView({ line }: { line: Line }) {
  switch (line.kind) {
    case 'echo':
      return (
        <div className="mt-1 flex first:mt-0" data-testid="terminal-echo">
          {line.interrupted === true ? (
            <span className="w-4 shrink-0" />
          ) : (
            <StatusMark status={line.status} />
          )}
          <div className="min-w-0 break-all whitespace-pre-wrap">
            <PromptLabel info={line.prompt} />
            <HighlightedInput text={line.input} />
            {line.interrupted === true && <span className="term-muted">^C</span>}
          </div>
        </div>
      )
    case 'text':
      return (
        <Indented className="min-h-[1lh] break-words whitespace-pre-wrap">
          <Segs segs={line.segs} />
        </Indented>
      )
    case 'table':
      return <TableView rows={line.rows} {...(line.head ? { head: line.head } : {})} />
    case 'code':
      return <CodeView code={line.code} language={line.language} firstLine={line.firstLine} />
  }
}
