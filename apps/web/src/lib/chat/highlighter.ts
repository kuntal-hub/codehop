import type { HighlighterCore, ThemedToken } from 'shiki/core'

/**
 * Shiki with VS Code's Light+/Dark+ themes. Everything (core, engine, themes, each grammar) is
 * loaded lazily on first use, so none of it is in the initial bundle.
 */

type Loader = () => Promise<unknown>

/** Canonical grammar name → lazy import. Each becomes its own chunk. */
const GRAMMARS: Record<string, Loader> = {
  typescript: () => import('shiki/langs/typescript.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  bash: () => import('shiki/langs/bash.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  xml: () => import('shiki/langs/xml.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  diff: () => import('shiki/langs/diff.mjs'),
  dockerfile: () => import('shiki/langs/dockerfile.mjs'),
}

const ALIASES: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  py: 'python',
  sh: 'bash',
  shell: 'bash',
  shellscript: 'bash',
  zsh: 'bash',
  console: 'bash',
  yml: 'yaml',
  md: 'markdown',
  rs: 'rust',
  'c++': 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  h: 'c',
  cs: 'csharp',
  'c#': 'csharp',
  rb: 'ruby',
  kt: 'kotlin',
  htm: 'html',
  svg: 'xml',
  docker: 'dockerfile',
  patch: 'diff',
}

/** Maps a fence info string (e.g. "ts", "Python") to a supported grammar, or null. */
export function resolveLanguage(lang: string | undefined): string | null {
  if (!lang) return null
  const key = lang.trim().toLowerCase()
  const name = ALIASES[key] ?? key
  return name in GRAMMARS ? name : null
}

/** Larger blocks are shown as plain text to keep the UI responsive. */
export const MAX_HIGHLIGHT_CHARS = 30_000

let highlighterPromise: Promise<HighlighterCore> | null = null
const loading = new Map<string, Promise<void>>()

function getHighlighter(): Promise<HighlighterCore> {
  highlighterPromise ??= (async () => {
    const [{ createHighlighterCore }, { createJavaScriptRegexEngine }] = await Promise.all([
      import('shiki/core'),
      import('shiki/engine/javascript'),
    ])
    return createHighlighterCore({
      themes: [import('shiki/themes/light-plus.mjs'), import('shiki/themes/dark-plus.mjs')],
      langs: [],
      engine: createJavaScriptRegexEngine(),
    })
  })()
  return highlighterPromise
}

async function ensureLanguage(h: HighlighterCore, lang: string): Promise<void> {
  if (h.getLoadedLanguages().includes(lang)) return
  let p = loading.get(lang)
  if (!p) {
    const load = GRAMMARS[lang]
    if (!load) return
    p = load().then((mod) =>
      h.loadLanguage((mod as { default: Parameters<HighlighterCore['loadLanguage']>[0] }).default),
    )
    loading.set(lang, p)
  }
  await p
}

/**
 * Tokenises code with both themes at once. Each token's `htmlStyle` carries `--shiki-light` and
 * `--shiki-dark` CSS variables, so switching theme needs no re-highlighting.
 * Returns null for unsupported languages or oversized input.
 */
export async function highlight(
  code: string,
  lang: string | undefined,
): Promise<ThemedToken[][] | null> {
  const resolved = resolveLanguage(lang)
  if (resolved === null || code.length > MAX_HIGHLIGHT_CHARS) return null
  const h = await getHighlighter()
  await ensureLanguage(h, resolved)
  return h.codeToTokens(code, {
    lang: resolved,
    themes: { light: 'light-plus', dark: 'dark-plus' },
    defaultColor: false,
    tokenizeMaxLineLength: 2000,
  }).tokens
}
