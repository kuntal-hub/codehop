import { useEffect, useMemo, useRef } from 'react'
import { MonacoBinding } from 'y-monaco'
import type { Awareness } from 'y-protocols/awareness'
import { cssString, readPresenceUser } from '@/lib/collab/presence'
import { emitTopLine, setActiveEditor } from '@/lib/editor/activeEditor'
import { createTabModel, monaco } from '@/lib/editor/monaco'
import {
  resolveEditorSettings,
  useEditorPrefs,
  type ResolvedEditorSettings,
} from '@/store/editorPrefs'
import type { EditorProps } from './editorProps'

/** Per-tab scroll position, cursor and folding, kept while switching tabs. */
const viewStates = new Map<string, monaco.editor.ICodeEditorViewState | null>()

/**
 * y-monaco marks remote selections with `yRemoteSelection-<clientId>` classes; this keeps a style
 * sheet with each person's colour and name label in sync with the awareness states.
 */
function remoteCursorStyles(awareness: Awareness): () => void {
  const style = document.createElement('style')
  document.head.append(style)
  const render = () => {
    let css = ''
    awareness.getStates().forEach((state, clientId) => {
      if (clientId === awareness.clientID || !Number.isSafeInteger(clientId)) return
      const user = readPresenceUser(state)
      if (!user) return
      const id = String(clientId)
      css +=
        `.yRemoteSelection-${id}{background-color:${user.colorLight}}` +
        `.yRemoteSelectionHead-${id}{border-color:${user.color}}` +
        `.yRemoteSelectionHead-${id}::after{content:${cssString(user.name)};background-color:${user.color}}`
    })
    style.textContent = css
  }
  render()
  awareness.on('change', render)
  return () => {
    awareness.off('change', render)
    style.remove()
  }
}

/** Editor options that follow the personal editor settings. */
function settingsOptions(s: ResolvedEditorSettings): monaco.editor.IEditorOptions {
  return {
    fontSize: s.fontSize,
    // Same spacing as the original 13px / 19px at every size.
    lineHeight: Math.round((s.fontSize * 19) / 13),
    wordWrap: s.wordWrap ? 'on' : 'off',
    minimap: { enabled: s.minimap },
    lineNumbers: s.lineNumbers ? 'on' : 'off',
    renderWhitespace: s.whitespace ? 'all' : 'selection',
    // Off: nothing pops up by itself; Ctrl+Space still opens the list.
    quickSuggestions: s.suggestions,
    suggestOnTriggerCharacters: s.suggestions,
    // Typing a snippet's name (`for`, `def`, `main`…) and pressing Tab expands it.
    tabCompletion: s.suggestions ? 'on' : 'off',
  }
}

/** Indentation lives on the model: what Tab inserts, and how wide a tab character looks. */
function applyTabSize(model: monaco.editor.ITextModel, tabSize: number): void {
  model.updateOptions({ tabSize, indentSize: tabSize, insertSpaces: true })
}

export default function MonacoEditor({
  tabDoc,
  language,
  readOnly,
  readOnlyMessage,
  theme,
}: EditorProps) {
  const host = useRef<HTMLDivElement>(null)
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null)
  const stored = useEditorPrefs((s) => s.settings)
  const settings = useMemo(() => resolveEditorSettings(stored, false), [stored])

  // Create the editor once per opened copy of the tab, and again when its language changes: the
  // TypeScript service reads the file type from the model's name, which can't change. Read-only,
  // theme and later settings changes are applied by the effects below, which run right after this one.
  useEffect(() => {
    const el = host.current
    if (!el) return
    const model = createTabModel(tabDoc.tabId, language)
    const initial = resolveEditorSettings(useEditorPrefs.getState().settings, false)
    applyTabSize(model, initial.tabSize)
    const editor = monaco.editor.create(el, {
      model,
      readOnly: true,
      automaticLayout: true,
      fontFamily: "'JetBrains Mono Variable', ui-monospace, monospace",
      scrollBeyondLastLine: false,
      renderLineHighlight: 'line',
      fixedOverflowWidgets: true,
      padding: { top: 6 },
      ...settingsOptions(initial),
    })
    const binding = new MonacoBinding(tabDoc.text, model, new Set([editor]), tabDoc.awareness)
    const saved = viewStates.get(tabDoc.tabId)
    if (saved) editor.restoreViewState(saved)
    const stopStyles = remoteCursorStyles(tabDoc.awareness)
    // The Markdown preview follows the editor's first visible line.
    const scrolled = editor.onDidScrollChange((e) => {
      if (!e.scrollTopChanged) return
      emitTopLine(tabDoc.tabId, editor.getVisibleRanges()[0]?.startLineNumber ?? 1)
    })
    editorRef.current = editor
    setActiveEditor({
      tabId: tabDoc.tabId,
      getSelectedText: () => {
        const selection = editor.getSelection()
        return selection ? model.getValueInRange(selection) : ''
      },
      focus: () => {
        editor.focus()
      },
      lineCount: () => model.getLineCount(),
      revealLine: (line, focus = true) => {
        editor.setPosition({ lineNumber: line, column: 1 })
        editor.revealLineInCenter(line)
        if (focus) editor.focus()
      },
    })
    return () => {
      viewStates.set(tabDoc.tabId, editor.saveViewState())
      setActiveEditor(null)
      scrolled.dispose()
      stopStyles()
      binding.destroy()
      editor.dispose()
      model.dispose()
      editorRef.current = null
    }
  }, [tabDoc, language])

  useEffect(() => {
    editorRef.current?.updateOptions({ readOnly, readOnlyMessage: { value: readOnlyMessage } })
  }, [tabDoc, language, readOnly, readOnlyMessage])

  useEffect(() => {
    const editor = editorRef.current
    if (!editor) return
    editor.updateOptions(settingsOptions(settings))
    const model = editor.getModel()
    if (model) applyTabSize(model, settings.tabSize)
  }, [tabDoc, language, settings])

  useEffect(() => {
    monaco.editor.setTheme(theme === 'dark' ? 'vs-dark' : 'vs')
  }, [theme])

  return <div ref={host} className="monaco-host absolute inset-0" data-testid="monaco-editor" />
}
