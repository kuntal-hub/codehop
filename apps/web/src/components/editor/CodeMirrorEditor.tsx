import { Compartment, EditorState } from '@codemirror/state'
import { EditorView, keymap } from '@codemirror/view'
import { basicSetup } from 'codemirror'
import { useEffect, useRef } from 'react'
import { yCollab, yUndoManagerKeymap } from 'y-codemirror.next'
import * as Y from 'yjs'
import { setActiveEditor } from '@/lib/editor/activeEditor'
import { loadLanguage, settingsExtension, vscodeTheme } from '@/lib/editor/codemirror'
import { resolveEditorSettings, useEditorPrefs } from '@/store/editorPrefs'
import type { EditorProps } from './editorProps'

/** CodeMirror 6 for touch devices, bound to the same Y.Text as Monaco. */
export default function CodeMirrorEditor({ tabDoc, language, readOnly, theme }: EditorProps) {
  const host = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const compartments = useRef({
    language: new Compartment(),
    readOnly: new Compartment(),
    settings: new Compartment(),
  })
  const stored = useEditorPrefs((s) => s.settings)

  useEffect(() => {
    const el = host.current
    if (!el) return
    const {
      language: languageSlot,
      readOnly: readOnlySlot,
      settings: settingsSlot,
    } = compartments.current
    const undoManager = new Y.UndoManager(tabDoc.text)
    const initial = resolveEditorSettings(useEditorPrefs.getState().settings, true)
    const view = new EditorView({
      parent: el,
      state: EditorState.create({
        doc: tabDoc.text.toString(),
        extensions: [
          keymap.of(yUndoManagerKeymap),
          basicSetup,
          vscodeTheme,
          settingsSlot.of(settingsExtension(initial)),
          languageSlot.of([]),
          readOnlySlot.of(EditorState.readOnly.of(true)),
          yCollab(tabDoc.text, tabDoc.awareness, { undoManager }),
        ],
      }),
    })
    viewRef.current = view
    setActiveEditor({
      tabId: tabDoc.tabId,
      getSelectedText: () => {
        const { from, to } = view.state.selection.main
        return view.state.sliceDoc(from, to)
      },
      focus: () => {
        view.focus()
      },
      lineCount: () => view.state.doc.lines,
      revealLine: (line, focus = true) => {
        const pos = view.state.doc.line(Math.min(line, view.state.doc.lines)).from
        view.dispatch({
          selection: { anchor: pos },
          effects: EditorView.scrollIntoView(pos, { y: 'center' }),
        })
        if (focus) view.focus()
      },
    })
    return () => {
      setActiveEditor(null)
      view.destroy()
      undoManager.destroy()
      viewRef.current = null
    }
  }, [tabDoc])

  useEffect(() => {
    let cancelled = false
    void loadLanguage(language).then((ext) => {
      if (cancelled) return
      viewRef.current?.dispatch({ effects: compartments.current.language.reconfigure(ext) })
    })
    return () => {
      cancelled = true
    }
  }, [tabDoc, language])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: compartments.current.readOnly.reconfigure([
        EditorState.readOnly.of(readOnly),
        EditorView.editable.of(!readOnly),
      ]),
    })
  }, [tabDoc, readOnly])

  useEffect(() => {
    viewRef.current?.dispatch({
      effects: compartments.current.settings.reconfigure(
        settingsExtension(resolveEditorSettings(stored, true)),
      ),
    })
  }, [tabDoc, stored])

  return (
    <div
      ref={host}
      className="absolute inset-0"
      data-testid="codemirror-editor"
      data-theme={theme}
    />
  )
}
