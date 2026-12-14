/**
 * File icons from Material Icon Theme (MIT, github.com/material-extensions/vscode-material-icon-theme),
 * the set VS Code's popular extension uses. Each icon is imported on its own so only these end up
 * in the bundle (Vite inlines the small SVGs as data URLs). Its licence ships in
 * public/third-party-licenses.txt.
 *
 * As in the extension, a tab's icon comes from its whole name first (`package.json`, `Dockerfile`,
 * `App.test.ts`), then its extension (`.tsx` is React), then its language.
 */
import type { TabLanguage } from '@codeshare/shared'
import c from 'material-icon-theme/icons/c.svg'
import certificate from 'material-icon-theme/icons/certificate.svg'
import consoleIcon from 'material-icon-theme/icons/console.svg'
import cpp from 'material-icon-theme/icons/cpp.svg'
import csharp from 'material-icon-theme/icons/csharp.svg'
import css from 'material-icon-theme/icons/css.svg'
import database from 'material-icon-theme/icons/database.svg'
import docker from 'material-icon-theme/icons/docker.svg'
import documentIcon from 'material-icon-theme/icons/document.svg'
import eslint from 'material-icon-theme/icons/eslint.svg'
import file from 'material-icon-theme/icons/file.svg'
import git from 'material-icon-theme/icons/git.svg'
import go from 'material-icon-theme/icons/go.svg'
import goMod from 'material-icon-theme/icons/go-mod.svg'
import h from 'material-icon-theme/icons/h.svg'
import hpp from 'material-icon-theme/icons/hpp.svg'
import html from 'material-icon-theme/icons/html.svg'
import java from 'material-icon-theme/icons/java.svg'
import javascript from 'material-icon-theme/icons/javascript.svg'
import javascriptMap from 'material-icon-theme/icons/javascript-map.svg'
import json from 'material-icon-theme/icons/json.svg'
import kotlin from 'material-icon-theme/icons/kotlin.svg'
import lock from 'material-icon-theme/icons/lock.svg'
import log from 'material-icon-theme/icons/log.svg'
import makefile from 'material-icon-theme/icons/makefile.svg'
import markdown from 'material-icon-theme/icons/markdown.svg'
import nodejs from 'material-icon-theme/icons/nodejs.svg'
import npm from 'material-icon-theme/icons/npm.svg'
import php from 'material-icon-theme/icons/php.svg'
import prettier from 'material-icon-theme/icons/prettier.svg'
import python from 'material-icon-theme/icons/python.svg'
import react from 'material-icon-theme/icons/react.svg'
import reactTs from 'material-icon-theme/icons/react_ts.svg'
import readme from 'material-icon-theme/icons/readme.svg'
import ruby from 'material-icon-theme/icons/ruby.svg'
import rust from 'material-icon-theme/icons/rust.svg'
import svg from 'material-icon-theme/icons/svg.svg'
import swift from 'material-icon-theme/icons/swift.svg'
import table from 'material-icon-theme/icons/table.svg'
import testJs from 'material-icon-theme/icons/test-js.svg'
import testJsx from 'material-icon-theme/icons/test-jsx.svg'
import testTs from 'material-icon-theme/icons/test-ts.svg'
import todo from 'material-icon-theme/icons/todo.svg'
import tsconfig from 'material-icon-theme/icons/tsconfig.svg'
import tune from 'material-icon-theme/icons/tune.svg'
import typescript from 'material-icon-theme/icons/typescript.svg'
import typescriptDef from 'material-icon-theme/icons/typescript-def.svg'
import vite from 'material-icon-theme/icons/vite.svg'
import xml from 'material-icon-theme/icons/xml.svg'
import yaml from 'material-icon-theme/icons/yaml.svg'

export const FILE_ICONS = {
  c,
  certificate,
  console: consoleIcon,
  cpp,
  csharp,
  css,
  database,
  docker,
  document: documentIcon,
  eslint,
  file,
  git,
  go,
  'go-mod': goMod,
  h,
  hpp,
  html,
  java,
  javascript,
  'javascript-map': javascriptMap,
  json,
  kotlin,
  lock,
  log,
  makefile,
  markdown,
  nodejs,
  npm,
  php,
  prettier,
  python,
  react,
  react_ts: reactTs,
  readme,
  ruby,
  rust,
  svg,
  swift,
  table,
  'test-js': testJs,
  'test-jsx': testJsx,
  'test-ts': testTs,
  todo,
  tsconfig,
  tune,
  typescript,
  'typescript-def': typescriptDef,
  vite,
  xml,
  yaml,
} satisfies Record<string, string>

export type FileIconName = keyof typeof FILE_ICONS

const BY_LANGUAGE: Record<TabLanguage, FileIconName> = {
  plaintext: 'file',
  javascript: 'javascript',
  typescript: 'typescript',
  python: 'python',
  java: 'java',
  c: 'c',
  cpp: 'cpp',
  csharp: 'csharp',
  go: 'go',
  rust: 'rust',
  php: 'php',
  ruby: 'ruby',
  kotlin: 'kotlin',
  swift: 'swift',
  sql: 'database',
  html: 'html',
  css: 'css',
  json: 'json',
  yaml: 'yaml',
  xml: 'xml',
  markdown: 'markdown',
  shell: 'console',
}

/** Whole (lower-case) file names with their own icon. */
const BY_NAME: Partial<Record<string, FileIconName>> = {
  'package.json': 'nodejs',
  'package-lock.json': 'npm',
  '.npmrc': 'npm',
  '.npmignore': 'npm',
  '.gitignore': 'git',
  '.gitattributes': 'git',
  '.gitmodules': 'git',
  '.gitkeep': 'git',
  dockerfile: 'docker',
  '.dockerignore': 'docker',
  'docker-compose.yml': 'docker',
  'docker-compose.yaml': 'docker',
  'compose.yml': 'docker',
  'compose.yaml': 'docker',
  makefile: 'makefile',
  'go.mod': 'go-mod',
  'go.sum': 'go-mod',
  license: 'certificate',
  'license.md': 'certificate',
  'license.txt': 'certificate',
  readme: 'readme',
  'readme.md': 'readme',
  'readme.txt': 'readme',
  todo: 'todo',
  'todo.md': 'todo',
  'todo.txt': 'todo',
  '.env': 'tune',
  '.prettierrc': 'prettier',
  '.eslintrc': 'eslint',
  'yarn.lock': 'lock',
  'pnpm-lock.yaml': 'lock',
}

/** Name patterns, tried in order after whole names. */
const BY_PATTERN: [RegExp, FileIconName][] = [
  [/^tsconfig(\..+)?\.json$/, 'tsconfig'],
  [/^jsconfig(\..+)?\.json$/, 'tsconfig'],
  [/^vite\.config\.[cm]?[jt]s$/, 'vite'],
  [/^(\.eslintrc(\..+)?|eslint\.config\.[cm]?[jt]s)$/, 'eslint'],
  [/^(\.prettierrc(\..+)?|prettier\.config\.[cm]?[jt]s)$/, 'prettier'],
  [/^\.env(\..+)?$/, 'tune'],
  [/\.d\.[cm]?ts$/, 'typescript-def'],
  [/\.(test|spec)\.[cm]?ts$/, 'test-ts'],
  [/\.(test|spec)\.tsx$/, 'test-ts'],
  [/\.(test|spec)\.[cm]?js$/, 'test-js'],
  [/\.(test|spec)\.jsx$/, 'test-jsx'],
  [/\.js\.map$/, 'javascript-map'],
]

/** Extensions whose icon differs from their language's. */
const BY_EXTENSION: Partial<Record<string, FileIconName>> = {
  tsx: 'react_ts',
  jsx: 'react',
  h: 'h',
  hh: 'hpp',
  hpp: 'hpp',
  hxx: 'hpp',
  svg: 'svg',
  txt: 'document',
  log: 'log',
  csv: 'table',
  tsv: 'table',
  lock: 'lock',
}

/** The icon for a tab called `title` in `language`. */
export function fileIconName(title: string, language: TabLanguage): FileIconName {
  const name = title.trim().toLowerCase()
  const byName = BY_NAME[name]
  if (byName) return byName
  for (const [pattern, icon] of BY_PATTERN) if (pattern.test(name)) return icon
  const dot = name.lastIndexOf('.')
  const byExtension = dot > 0 ? BY_EXTENSION[name.slice(dot + 1)] : undefined
  return byExtension ?? BY_LANGUAGE[language]
}
