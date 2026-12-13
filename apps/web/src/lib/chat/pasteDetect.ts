/**
 * Decides whether pasted text looks like code and, if so, guesses its language.
 * Pure and heuristic: tuned to avoid wrapping ordinary prose or lists.
 */

export interface CodeGuess {
  /** Fence language ('' when unknown). */
  language: string
}

const STRUCTURAL_END = /[;{}()[\],]$|=>$|:$/
const STRUCTURAL_START = /^[}\])]|^<\/?[A-Za-z!?]|^#(include|define|!)|^@\w/
const INDENTED = /^(?: {2,}|\t)\S/
const KEYWORD_START =
  /^(import|export|from|const|let|var|function|async|await|def|class|return|if\s*\(|for\s*\(|while\s*\(|elif|else\b|try\b|catch\b|public|private|protected|static|package|func|fn|impl|use|struct|enum|interface|type\s+\w+\s*=|#include|using|namespace|echo|sudo|npm|pnpm|yarn|git|cd|ls|SELECT|INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|WITH)\b/
const CODE_TOKENS = /=>|==|!=|&&|\|\||::|->|\w\(.*\)|\w+\s*=\s*\S|\{|\}|;\s*$/
const BULLET = /^([-*•+]|\d+[.)])\s+\S/

function isProseLine(trimmed: string): boolean {
  if (BULLET.test(trimmed)) return true
  const words = trimmed.split(/\s+/).length
  return words >= 6 && /[.!?"')]$/.test(trimmed) && !/[;{}=<>]/.test(trimmed)
}

function isCodeLine(line: string): boolean {
  const t = line.trim()
  return (
    STRUCTURAL_END.test(t) ||
    STRUCTURAL_START.test(t) ||
    KEYWORD_START.test(t) ||
    (INDENTED.test(line) && !isProseLine(t)) ||
    (CODE_TOKENS.test(t) && !isProseLine(t))
  )
}

function parsesAsJson(text: string): boolean {
  const t = text.trim()
  if (!/^[[{]/.test(t)) return false
  try {
    JSON.parse(t)
    return true
  } catch {
    return false
  }
}

export function detectCode(text: string): CodeGuess | null {
  if (text.includes('```')) return null
  const normalized = text.replace(/\r\n?/g, '\n')
  const lines = normalized.split('\n').filter((l) => l.trim() !== '')
  if (lines.length < 2) return null
  if (parsesAsJson(normalized)) return { language: 'json' }

  let code = 0
  let prose = 0
  for (const line of lines) {
    if (isCodeLine(line)) code++
    else if (isProseLine(line.trim())) prose++
  }
  if (code / lines.length < 0.5 || prose / lines.length >= 0.4) return null
  return { language: guessLanguage(normalized) }
}

/** Ordered rules: the first match wins. */
const RULES: [string, (t: string) => boolean][] = [
  ['php', (t) => /<\?php/.test(t)],
  ['xml', (t) => /^\s*<\?xml/.test(t)],
  [
    'html',
    (t) => /<(!doctype|html|head|body|div|span|p|a|ul|li|section|script|style)[\s>]/i.test(t),
  ],
  [
    'python',
    (t) =>
      /^\s*(def \w+\(|class \w+.*:\s*$|from [\w.]+ import |import \w+\s*$|elif |if __name__)/m.test(
        t,
      ) ||
      (/^\s*print\(/m.test(t) && /:\s*$/m.test(t)),
  ],
  ['go', (t) => /^package \w+/m.test(t) || (/\bfunc\b/.test(t) && /:=/.test(t))],
  ['rust', (t) => /\bfn \w+\s*[(<]|\blet mut\b|\bimpl\b|println!\(|::new\(/.test(t)],
  ['csharp', (t) => /using System;|Console\.Write|namespace \w+\s*[{;]/.test(t)],
  [
    'java',
    (t) => /\bpublic (static )?(final )?(class|void|int|String)\b|System\.out\.print/.test(t),
  ],
  ['cpp', (t) => /#include\s*[<"]/.test(t) && /std::|cout|class |template</.test(t)],
  ['c', (t) => /#include\s*[<"]/.test(t)],
  [
    'sql',
    (t) =>
      /^\s*(select\b[\s\S]*\bfrom\b|insert into|update \w+ set|delete from|create (table|index|view)|alter table|with \w+ as \()/im.test(
        t,
      ),
  ],
  [
    'bash',
    (t) =>
      /^#!.*\b(ba|z)?sh\b/.test(t) ||
      /^\s*(\$ |sudo |apt(-get)? |brew |npm |pnpm |yarn |git |cd |ls |echo |export \w+=|curl |docker )/m.test(
        t,
      ),
  ],
  [
    'css',
    (t) =>
      /^\s*[.#@:]?[\w\-[\]=".:>~+*, ]+\{\s*$/m.test(t) && /^\s*[\w-]+\s*:\s*[^;]+;\s*$/m.test(t),
  ],
  ['tsx', (t) => isTs(t) && hasJsx(t)],
  ['typescript', isTs],
  ['jsx', (t) => isJs(t) && hasJsx(t)],
  ['javascript', isJs],
  ['yaml', (t) => isYaml(t)],
]

function isTs(t: string): boolean {
  return /:\s*(string|number|boolean|any|unknown|void|never)\b|\binterface \w+|\btype \w+\s*=|\bimport type\b|\bas const\b|\w+<[A-Z]\w*>\(|\benum \w+ \{/.test(
    t,
  )
}

function isJs(t: string): boolean {
  return /\b(const|let|var|function)\b|=>|console\.log|require\(|\bexport (default )?\w/.test(t)
}

function hasJsx(t: string): boolean {
  return /return\s*\(\s*</.test(t) || /<[A-Z]\w*[\s/>]/.test(t) || /<\/[a-z]+>/.test(t)
}

function isYaml(t: string): boolean {
  const lines = t.split('\n').filter((l) => l.trim() !== '' && !l.trim().startsWith('#'))
  if (/[{};]/.test(t)) return false
  const yamlish = lines.filter((l) => /^\s*(- )?[\w.-]+:(\s|$)/.test(l) || /^\s*- \S/.test(l))
  return yamlish.length / lines.length >= 0.7
}

export function guessLanguage(text: string): string {
  for (const [lang, test] of RULES) if (test(text)) return lang
  return ''
}

/** Wraps code in a fenced block (with a trailing newline trimmed). */
export function fence(code: string, language: string): string {
  return `\`\`\`${language}\n${code.replace(/\s+$/, '')}\n\`\`\``
}
