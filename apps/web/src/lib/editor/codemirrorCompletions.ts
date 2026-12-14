import { snippetCompletion, type Completion, type CompletionSource } from '@codemirror/autocomplete'
import { EditorState, type Extension } from '@codemirror/state'
import type { TabLanguage } from '@codeshare/shared'
import { codemirrorSnippetBody, DEFAULT_WORD_PATTERN, LANGUAGE_COMPLETIONS } from './completionData'
import { documentWords } from './documentWords'

/** CodeMirror packages that already complete keywords, snippets and local names themselves. */
const HAS_OWN_COMPLETIONS = new Set<TabLanguage>([
  'javascript',
  'typescript',
  'python',
  'go',
  'sql',
  'html',
  'css',
])

/** Keyword, built-in, snippet and document-word suggestions for `language`, if it has any. */
export function completionsFor(language: TabLanguage): Extension {
  const data = LANGUAGE_COMPLETIONS[language]
  if (!data || HAS_OWN_COMPLETIONS.has(language)) return []

  const keywords = new Set([...data.keywords, ...(data.builtins ?? [])])
  const fixed: Completion[] = [
    ...data.snippets.map((s) =>
      snippetCompletion(codemirrorSnippetBody(s.body), {
        label: s.label,
        detail: s.detail,
        type: 'text',
        boost: -1,
      }),
    ),
    ...data.keywords.map((label) => ({ label, type: 'keyword' })),
    ...(data.builtins ?? []).map((label) => ({
      label,
      type: /^[A-Z]/.test(label) ? 'class' : 'function',
    })),
  ]
  const pattern = data.wordPattern ?? DEFAULT_WORD_PATTERN
  const before = new RegExp(`(?:${pattern.source})$`)
  const whole = new RegExp(`^(?:${pattern.source})?$`)

  const source: CompletionSource = (ctx) => {
    const typed = ctx.matchBefore(before)
    if (!typed && !ctx.explicit) return null
    const from = typed?.from ?? ctx.pos
    const line = ctx.state.doc.lineAt(ctx.pos)
    const after = new RegExp(`^(?:${pattern.source})`).exec(line.text.slice(ctx.pos - line.from))
    const current = ctx.state.sliceDoc(from, ctx.pos) + (after?.[0] ?? '')
    const local = documentWords(ctx.state.doc.toString(), pattern, current, keywords).map(
      (label): Completion => ({ label, type: 'variable', boost: -2 }),
    )
    return { from, options: [...fixed, ...local], validFor: whole }
  }
  return EditorState.languageData.of(() => [{ autocomplete: source }])
}
