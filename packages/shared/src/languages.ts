/**
 * Languages a tab can have. The id doubles as the Monaco language id; the web app maps it to a
 * CodeMirror mode. Extensions are used for downloads and to infer a language from a file name.
 */
export const TAB_LANGUAGES = {
  plaintext: { label: 'Plain Text', ext: 'txt' },
  javascript: { label: 'JavaScript', ext: 'js' },
  typescript: { label: 'TypeScript', ext: 'ts' },
  python: { label: 'Python', ext: 'py' },
  java: { label: 'Java', ext: 'java' },
  c: { label: 'C', ext: 'c' },
  cpp: { label: 'C++', ext: 'cpp' },
  csharp: { label: 'C#', ext: 'cs' },
  go: { label: 'Go', ext: 'go' },
  rust: { label: 'Rust', ext: 'rs' },
  php: { label: 'PHP', ext: 'php' },
  ruby: { label: 'Ruby', ext: 'rb' },
  kotlin: { label: 'Kotlin', ext: 'kt' },
  swift: { label: 'Swift', ext: 'swift' },
  sql: { label: 'SQL', ext: 'sql' },
  html: { label: 'HTML', ext: 'html' },
  css: { label: 'CSS', ext: 'css' },
  json: { label: 'JSON', ext: 'json' },
  yaml: { label: 'YAML', ext: 'yaml' },
  xml: { label: 'XML', ext: 'xml' },
  markdown: { label: 'Markdown', ext: 'md' },
  shell: { label: 'Shell Script', ext: 'sh' },
} as const satisfies Record<string, { label: string; ext: string }>

export type TabLanguage = keyof typeof TAB_LANGUAGES

export const TAB_LANGUAGE_IDS = Object.keys(TAB_LANGUAGES) as [TabLanguage, ...TabLanguage[]]

/** Extra extensions and code-fence hints that map onto a tab language. */
const ALIASES: Record<string, TabLanguage> = {
  txt: 'plaintext',
  text: 'plaintext',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'javascript',
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  h: 'c',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  'c++': 'cpp',
  cs: 'csharp',
  'c#': 'csharp',
  golang: 'go',
  rs: 'rust',
  rb: 'ruby',
  kt: 'kotlin',
  kts: 'kotlin',
  htm: 'html',
  yml: 'yaml',
  svg: 'xml',
  md: 'markdown',
  sh: 'shell',
  bash: 'shell',
  zsh: 'shell',
  console: 'shell',
}

function isTabLanguage(value: string): value is TabLanguage {
  return Object.hasOwn(TAB_LANGUAGES, value)
}

/** Maps a code-fence hint or extension (`ts`, `bash`, `Python`) to a tab language. */
export function tabLanguageFromHint(hint: string | undefined): TabLanguage | undefined {
  const key = (hint ?? '').trim().toLowerCase()
  if (key === '') return undefined
  if (isTabLanguage(key)) return key
  return Object.hasOwn(ALIASES, key) ? ALIASES[key] : undefined
}

/** Infers the language from a file name's extension (`main.py` → python). */
export function tabLanguageFromFileName(name: string): TabLanguage | undefined {
  const dot = name.lastIndexOf('.')
  if (dot <= 0 || dot === name.length - 1) return undefined
  return tabLanguageFromHint(name.slice(dot + 1))
}

/** JSX flavours keep their `x` when switching between JavaScript and TypeScript. */
const JSX_EXT: Partial<Record<string, Partial<Record<TabLanguage, string>>>> = {
  jsx: { typescript: 'tsx' },
  tsx: { javascript: 'jsx' },
}

/**
 * The title after the tab switches to `language`, as a file name would change: a known extension
 * is swapped for the language's own (`index.js` → `index.ts`), a name without one gains it
 * (`notes` → `notes.py`), and a name that already means `language` (`App.tsx`) is kept. An
 * unknown extension is kept too (`my.config` → `my.config.py`), so no part of the name is lost.
 */
export function retitleForLanguage(
  title: string,
  language: TabLanguage,
  maxLength = Number.POSITIVE_INFINITY,
): string {
  const current = tabLanguageFromFileName(title)
  if (current === language) return title
  const dot = title.lastIndexOf('.')
  const oldExt = current !== undefined ? title.slice(dot + 1).toLowerCase() : ''
  const ext = JSX_EXT[oldExt]?.[language] ?? TAB_LANGUAGES[language].ext
  let base = current !== undefined ? title.slice(0, dot) : title.replace(/\.+$/, '')
  if (base === '') base = 'untitled'
  if (base.length + ext.length + 1 > maxLength) base = base.slice(0, maxLength - ext.length - 1)
  return `${base}.${ext}`
}

/** File name for downloads: the title, made safe, with the language's extension. */
export function fileNameForTab(title: string, language: TabLanguage): string {
  const safe =
    title
      .replace(/[\\/:*?"<>|]/g, '_')
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim()
      .replace(/^\.+/, '') || 'untitled'
  if (tabLanguageFromFileName(safe) === language) return safe
  return `${safe}.${TAB_LANGUAGES[language].ext}`
}
