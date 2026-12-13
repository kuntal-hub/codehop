import type { ThemedToken } from 'shiki/core'
import { Fragment, useEffect, useState, type CSSProperties } from 'react'
import { Codicon } from '@/components/Codicon'
import { copyWithToast } from '@/lib/clipboard'
import { highlight } from '@/lib/chat/highlighter'

function useHighlightedTokens(code: string, language: string | undefined): ThemedToken[][] | null {
  const key = `${language ?? ''}\u0000${code}`
  const [result, setResult] = useState<{ key: string; tokens: ThemedToken[][] | null } | null>(null)
  useEffect(() => {
    let cancelled = false
    highlight(code, language)
      .then((tokens) => {
        if (!cancelled) setResult({ key, tokens })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [code, language, key])
  return result?.key === key ? result.tokens : null
}

/** Fenced code block: language label, Copy button, lazily highlighted with VS Code themes. */
export function CodeBlock({ code, language }: { code: string; language?: string | undefined }) {
  const tokens = useHighlightedTokens(code, language)
  return (
    <div
      className="border-border my-1 overflow-hidden rounded-[3px] border"
      data-testid="code-block"
    >
      <div className="bg-tabs text-muted flex h-6 items-center justify-between pr-1 pl-2 text-[11px]">
        <span className="font-mono">{language || 'text'}</span>
        <button
          type="button"
          className="hover:bg-list-hover hover:text-fg flex h-5 items-center gap-1 rounded-[3px] px-1.5"
          aria-label="Copy code"
          onClick={() => {
            void copyWithToast(code, 'Code copied')
          }}
        >
          <Codicon name="copy" />
          Copy
        </button>
      </div>
      <pre className="bg-editor text-editor-fg overflow-x-auto p-2 font-mono text-[12px] leading-[18px]">
        <code>
          {tokens
            ? tokens.map((line, i) => (
                <Fragment key={i}>
                  {line.map((t, j) => (
                    <span key={j} className="shiki-tok" style={t.htmlStyle as CSSProperties}>
                      {t.content}
                    </span>
                  ))}
                  {i < tokens.length - 1 ? '\n' : null}
                </Fragment>
              ))
            : code}
        </code>
      </pre>
    </div>
  )
}
