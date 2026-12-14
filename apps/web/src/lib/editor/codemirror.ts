/**
 * CodeMirror 6 setup for touch devices (Monaco doesn't support mobile browsers). Loaded lazily.
 * Colours come from CSS variables (see index.css), so one theme follows Light+ and Dark+.
 */
import { autocompletion } from '@codemirror/autocomplete'
import {
  HighlightStyle,
  indentUnit,
  StreamLanguage,
  syntaxHighlighting,
} from '@codemirror/language'
import { EditorState, type Extension } from '@codemirror/state'
import { EditorView, highlightWhitespace } from '@codemirror/view'
import { tags as t } from '@lezer/highlight'
import type { TabLanguage } from '@codeshare/shared'
import type { ResolvedEditorSettings } from '@/store/editorPrefs'
import { completionsFor } from './codemirrorCompletions'

/** Language support, imported on first use. */
const LANGUAGES: Record<TabLanguage, () => Promise<Extension>> = {
  plaintext: () => Promise.resolve([]),
  javascript: async () => (await import('@codemirror/lang-javascript')).javascript({ jsx: true }),
  typescript: async () =>
    (await import('@codemirror/lang-javascript')).javascript({ jsx: true, typescript: true }),
  python: async () => (await import('@codemirror/lang-python')).python(),
  java: async () => (await import('@codemirror/lang-java')).java(),
  c: async () => (await import('@codemirror/lang-cpp')).cpp(),
  cpp: async () => (await import('@codemirror/lang-cpp')).cpp(),
  csharp: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).csharp),
  go: async () => (await import('@codemirror/lang-go')).go(),
  rust: async () => (await import('@codemirror/lang-rust')).rust(),
  php: async () => (await import('@codemirror/lang-php')).php(),
  ruby: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/ruby')).ruby),
  kotlin: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike')).kotlin),
  swift: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/swift')).swift),
  sql: async () => (await import('@codemirror/lang-sql')).sql(),
  html: async () => (await import('@codemirror/lang-html')).html(),
  css: async () => (await import('@codemirror/lang-css')).css(),
  json: async () => (await import('@codemirror/lang-json')).json(),
  yaml: async () => (await import('@codemirror/lang-yaml')).yaml(),
  xml: async () => (await import('@codemirror/lang-xml')).xml(),
  markdown: async () => (await import('@codemirror/lang-markdown')).markdown(),
  shell: async () =>
    StreamLanguage.define((await import('@codemirror/legacy-modes/mode/shell')).shell),
}

/** Language support plus our keyword/snippet/word suggestions where the package has none. */
export async function loadLanguage(language: TabLanguage): Promise<Extension> {
  const support = await LANGUAGES[language]().catch(() => [])
  return [support, completionsFor(language)]
}

const highlight = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: 'var(--syn-keyword)' },
  { tag: [t.controlKeyword, t.moduleKeyword], color: 'var(--syn-control)' },
  { tag: [t.string, t.special(t.string), t.character], color: 'var(--syn-string)' },
  { tag: [t.number, t.bool, t.null, t.atom], color: 'var(--syn-number)' },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: 'var(--syn-comment)' },
  { tag: [t.typeName, t.className, t.namespace], color: 'var(--syn-type)' },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName],
    color: 'var(--syn-function)',
  },
  { tag: [t.variableName, t.propertyName, t.attributeName], color: 'var(--syn-variable)' },
  { tag: [t.constant(t.variableName), t.standard(t.variableName)], color: 'var(--syn-constant)' },
  { tag: [t.tagName, t.angleBracket], color: 'var(--syn-tag)' },
  { tag: t.regexp, color: 'var(--syn-regexp)' },
  { tag: t.heading, color: 'var(--syn-keyword)', fontWeight: 'bold' },
  { tag: t.emphasis, fontStyle: 'italic' },
  { tag: t.strong, fontWeight: 'bold' },
  { tag: t.link, color: 'var(--syn-string)', textDecoration: 'underline' },
  { tag: t.invalid, color: 'var(--vsc-error)' },
])

/** VS Code-like chrome for CodeMirror, driven by the app's CSS variables. */
export const vscodeTheme: Extension = [
  EditorView.theme({
    '&': {
      height: '100%',
      color: 'var(--vsc-editor-fg)',
      backgroundColor: 'var(--vsc-editor-bg)',
    },
    '.cm-scroller': {
      fontFamily: 'var(--font-mono)',
      lineHeight: '1.5',
      // Match Monaco, which shows => and != as typed.
      fontVariantLigatures: 'none',
    },
    '.cm-content': { caretColor: 'var(--vsc-editor-fg)' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--vsc-editor-fg)' },
    '&.cm-focused': { outline: 'none' },
    '.cm-gutters': {
      backgroundColor: 'var(--vsc-editor-bg)',
      color: 'var(--syn-line-number)',
      border: 'none',
    },
    '.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--vsc-editor-fg)' },
    '.cm-activeLine': { backgroundColor: 'var(--syn-active-line)' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection':
      { backgroundColor: 'var(--syn-selection)' },
    '.cm-panels': { backgroundColor: 'var(--vsc-widget-bg)', color: 'var(--vsc-fg)' },
    '.cm-tooltip': {
      backgroundColor: 'var(--vsc-widget-bg)',
      border: '1px solid var(--vsc-widget-border)',
    },
  }),
  syntaxHighlighting(highlight),
]

/** The personal editor settings, as CodeMirror extensions (there is no minimap here). */
export function settingsExtension(s: ResolvedEditorSettings): Extension {
  return [
    EditorView.theme({ '&': { fontSize: `${String(s.fontSize)}px` } }),
    s.wordWrap ? EditorView.lineWrapping : [],
    // basicSetup always adds the line-number gutter; hiding it keeps the fold markers.
    s.lineNumbers ? [] : EditorView.theme({ '.cm-lineNumbers': { display: 'none' } }),
    EditorState.tabSize.of(s.tabSize),
    indentUnit.of(' '.repeat(s.tabSize)),
    s.whitespace ? highlightWhitespace() : [],
    // Off: nothing pops up while typing; Ctrl+Space still opens the list.
    autocompletion({ activateOnTyping: s.suggestions }),
  ]
}
