/**
 * Monaco, trimmed to what a shared scratchpad needs. Loaded lazily (only on pointer devices).
 *
 * `monaco-editor`'s main entry pulls in ~80 languages. Instead we take the core API, a curated set
 * of editor features and the Monarch tokenizers for our tab languages. Suggestions come from:
 * - the TypeScript/JavaScript, HTML, CSS and JSON language services. Each one's code and worker
 *   load the first time a tab in that language opens (the TypeScript worker is the big one);
 * - for every other language, keywords, built-ins, snippets and the file's own words
 *   (monacoCompletions.ts).
 */
import * as monaco from 'monaco-editor/editor/editor.api.js'
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker'
import CssWorker from 'monaco-editor/languages/features/css/css.worker.js?worker'
import HtmlWorker from 'monaco-editor/languages/features/html/html.worker.js?worker'
import JsonWorker from 'monaco-editor/languages/features/json/json.worker.js?worker'
import TsWorker from 'monaco-editor/languages/features/typescript/ts.worker.js?worker'
import {
  javascriptDefaults,
  JsxEmit,
  typescriptDefaults,
} from 'monaco-editor/languages/features/typescript/register.js'
import { registerCompletions } from './monacoCompletions'

import 'monaco-editor/features/codicon/register.js'
import 'monaco-editor/features/codeEditor/register.js'
import 'monaco-editor/features/bracketMatching/register.js'
import 'monaco-editor/features/caretOperations/register.js'
import 'monaco-editor/features/clipboard/register.js'
import 'monaco-editor/features/comment/register.js'
import 'monaco-editor/features/contextmenu/register.js'
import 'monaco-editor/features/cursorUndo/register.js'
import 'monaco-editor/features/dnd/register.js'
import 'monaco-editor/features/find/register.js'
import 'monaco-editor/features/folding/register.js'
import 'monaco-editor/features/fontZoom/register.js'
import 'monaco-editor/features/gotoLine/register.js'
import 'monaco-editor/features/hover/register.js'
import 'monaco-editor/features/indentation/register.js'
import 'monaco-editor/features/lineSelection/register.js'
import 'monaco-editor/features/linesOperations/register.js'
import 'monaco-editor/features/links/register.js'
import 'monaco-editor/features/longLinesHelper/register.js'
import 'monaco-editor/features/multicursor/register.js'
import 'monaco-editor/features/quickCommand/register.js'
import 'monaco-editor/features/readOnlyMessage/register.js'
import 'monaco-editor/features/parameterHints/register.js'
import 'monaco-editor/features/smartSelect/register.js'
import 'monaco-editor/features/snippet/register.js'
import 'monaco-editor/features/suggest/register.js'
// The suggestion popup itself. No `features/*/register.js` in Monaco 0.58 includes it (`suggest`
// only adds inline completions), so without this import there are no suggestions at all.
import 'monaco-editor/editor/contrib/suggest/browser/suggestController.js'
import 'monaco-editor/features/tokenization/register.js'
import 'monaco-editor/features/unicodeHighlighter/register.js'
import 'monaco-editor/features/wordHighlighter/register.js'
import 'monaco-editor/features/wordOperations/register.js'
// The language services above load Monaco's internal/common/workers.js on first use, which adds
// the CodeLens and drop-into-editor contributions to every editor made after it. Their services
// must be registered before the first editor exists, or each new editor throws "depends on
// UNKNOWN service" for them. These two modules only register those services.
import 'monaco-editor/editor/contrib/codelens/browser/codeLensCache.js'
import 'monaco-editor/editor/common/services/treeViewsDndService.js'

// Syntax colouring (Monarch tokenizers, each loaded on first use by Monaco itself).
import 'monaco-editor/languages/definitions/cpp/register.js' // c + cpp
import 'monaco-editor/languages/definitions/csharp/register.js'
import 'monaco-editor/languages/definitions/css/register.js'
import 'monaco-editor/languages/definitions/go/register.js'
import 'monaco-editor/languages/definitions/html/register.js'
import 'monaco-editor/languages/definitions/java/register.js'
import 'monaco-editor/languages/definitions/javascript/register.js'
import 'monaco-editor/languages/definitions/kotlin/register.js'
import 'monaco-editor/languages/definitions/markdown/register.js'
import 'monaco-editor/languages/definitions/php/register.js'
import 'monaco-editor/languages/definitions/python/register.js'
import 'monaco-editor/languages/definitions/ruby/register.js'
import 'monaco-editor/languages/definitions/rust/register.js'
import 'monaco-editor/languages/definitions/shell/register.js'
import 'monaco-editor/languages/definitions/sql/register.js'
import 'monaco-editor/languages/definitions/swift/register.js'
import 'monaco-editor/languages/definitions/typescript/register.js'
import 'monaco-editor/languages/definitions/xml/register.js'
import 'monaco-editor/languages/definitions/yaml/register.js'

// Language services (completions, hovers, diagnostics). JSON's also brings its grammar.
import 'monaco-editor/languages/features/css/register.js'
import 'monaco-editor/languages/features/html/register.js'
import 'monaco-editor/languages/features/json/register.js'

// Each language service asks for a worker by its language id; everything else is the editor's own.
self.MonacoEnvironment = {
  getWorker: (_moduleId: string, label: string) => {
    switch (label) {
      case 'typescript':
      case 'javascript':
        return new TsWorker()
      case 'css':
      case 'scss':
      case 'less':
        return new CssWorker()
      case 'html':
      case 'handlebars':
      case 'razor':
        return new HtmlWorker()
      case 'json':
        return new JsonWorker()
      default:
        return new EditorWorker()
    }
  },
}

/*
 * A tab is a scratch file, not part of a project:
 * - every file is its own module, so `const name = …` doesn't clash with DOM globals;
 * - JSX is allowed (TypeScript tabs use a .tsx name, JavaScript tabs .jsx);
 * - imports can't be resolved, so "cannot find module" errors are hidden.
 */
const UNRESOLVABLE_IMPORT_CODES = [2307, 2792, 7016]
for (const defaults of [typescriptDefaults, javascriptDefaults]) {
  defaults.setCompilerOptions({
    ...defaults.getCompilerOptions(),
    jsx: JsxEmit.Preserve,
    moduleDetection: 3, // ts.ModuleDetectionKind.Force
    esModuleInterop: true,
  })
  defaults.setDiagnosticsOptions({
    ...defaults.getDiagnosticsOptions(),
    diagnosticCodesToIgnore: UNRESOLVABLE_IMPORT_CODES,
  })
}

registerCompletions(monaco)

/** Model file names: the TypeScript service picks TS/TSX/JS/JSX parsing from the extension. */
const EXTENSIONS: Partial<Record<string, string>> = { typescript: '.tsx', javascript: '.jsx' }
let modelCount = 0

/** A new, uniquely named model for a tab in `language`. */
export function createTabModel(tabId: string, language: string): monaco.editor.ITextModel {
  modelCount += 1
  const uri = monaco.Uri.from({
    scheme: 'inmemory',
    path: `/${tabId}/${String(modelCount)}${EXTENSIONS[language] ?? ''}`,
  })
  return monaco.editor.createModel('', language, uri)
}

export { monaco }
