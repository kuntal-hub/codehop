import type * as Monaco from 'monaco-editor/editor/editor.api.js'
import { DEFAULT_WORD_PATTERN, LANGUAGE_COMPLETIONS } from './completionData'
import { documentWords } from './documentWords'

/** Languages whose Monaco language service already offers keywords and identifiers. */
const HAS_LANGUAGE_SERVICE = new Set(['javascript', 'typescript'])

/**
 * Registers keyword, built-in, snippet and document-word suggestions.
 *
 * Monaco asks providers group by group and stops at the first group with results, so a provider
 * registered for a language hides Monaco's own "words in this file" suggestions. That is why this
 * one offers the document's words itself.
 */
export function registerCompletions(monaco: typeof Monaco): void {
  const { CompletionItemKind: Kind, CompletionItemInsertTextRule: Rule } = monaco.languages

  for (const [language, data] of Object.entries(LANGUAGE_COMPLETIONS)) {
    const withWords = !HAS_LANGUAGE_SERVICE.has(language)
    const keywords = new Set([...data.keywords, ...(data.builtins ?? [])])

    monaco.languages.registerCompletionItemProvider(language, {
      provideCompletionItems(model, position) {
        const typed = model.getWordUntilPosition(position)
        const range = {
          startLineNumber: position.lineNumber,
          endLineNumber: position.lineNumber,
          startColumn: typed.startColumn,
          endColumn: typed.endColumn,
        }
        const suggestions: Monaco.languages.CompletionItem[] = []

        for (const snippet of data.snippets) {
          suggestions.push({
            label: snippet.label,
            kind: Kind.Snippet,
            detail: snippet.detail,
            documentation: { value: '```\n' + snippet.body.replace(/\\\$/g, '$') + '\n```' },
            insertText: snippet.body,
            insertTextRules: Rule.InsertAsSnippet,
            range,
          })
        }
        if (!withWords) return { suggestions }

        for (const word of data.keywords) {
          suggestions.push({ label: word, kind: Kind.Keyword, insertText: word, range })
        }
        for (const word of data.builtins ?? []) {
          const kind = /^[A-Z]/.test(word) ? Kind.Class : Kind.Function
          suggestions.push({ label: word, kind, insertText: word, range })
        }
        const current = model.getWordAtPosition(position)?.word ?? ''
        const pattern = data.wordPattern ?? DEFAULT_WORD_PATTERN
        for (const word of documentWords(model.getValue(), pattern, current, keywords)) {
          suggestions.push({ label: word, kind: Kind.Text, insertText: word, range })
        }
        return { suggestions }
      },
    })
  }
}
