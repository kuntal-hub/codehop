import { describe, expect, it } from 'vitest'
import { detectCode, fence } from './pasteDetect'

const samples: [string, string][] = [
  [
    'typescript',
    `interface User {
  id: string
  name: string
}

export function greet(u: User): string {
  return \`Hello \${u.name}\`
}`,
  ],
  [
    'javascript',
    `const add = (a, b) => a + b
console.log(add(1, 2))`,
  ],
  [
    'tsx',
    `export function Button(props: { label: string }) {
  return (
    <button className="btn">{props.label}</button>
  )
}`,
  ],
  [
    'python',
    `def fib(n):
    if n < 2:
        return n
    return fib(n - 1) + fib(n - 2)`,
  ],
  [
    'sql',
    `SELECT id, name
FROM users
WHERE active = 1
ORDER BY name;`,
  ],
  [
    'json',
    `{
  "name": "codeshare",
  "private": true
}`,
  ],
  [
    'html',
    `<div class="card">
  <p>Hello</p>
</div>`,
  ],
  [
    'css',
    `.card {
  color: red;
  padding: 4px;
}`,
  ],
  [
    'go',
    `package main

func main() {
	x := 1
	fmt.Println(x)
}`,
  ],
  [
    'rust',
    `fn main() {
    let mut v = Vec::new();
    v.push(1);
    println!("{:?}", v);
}`,
  ],
  [
    'java',
    `public class Main {
  public static void main(String[] args) {
    System.out.println("hi");
  }
}`,
  ],
  [
    'cpp',
    `#include <iostream>
int main() {
  std::cout << "hi";
}`,
  ],
  [
    'bash',
    `#!/usr/bin/env bash
set -e
echo "deploying"`,
  ],
  [
    'yaml',
    `services:
  web:
    image: nginx
    ports:
      - "80:80"`,
  ],
]

describe('detectCode', () => {
  it.each(samples)('detects %s', (language, text) => {
    expect(detectCode(text)).toEqual({ language })
  })

  it.each([
    ['single line of code', 'const x = 1'],
    ['short prose', 'Hey, can you look at this?\nI think the build is broken again.'],
    [
      'a paragraph',
      'We should ship this on Friday after the review is done.\nThe docs still need an update before that happens.\nLet me know what you think about it.',
    ],
    ['a bullet list', '- buy milk\n- call Ana\n- fix the login bug'],
    ['a numbered list', '1. Open the app\n2. Click create\n3. Share the code'],
    ['already fenced', '```ts\nconst x = 1\nconst y = 2\n```'],
    ['empty', ''],
  ])('ignores %s', (_label, text) => {
    expect(detectCode(text)).toBeNull()
  })

  it('handles CRLF line endings', () => {
    expect(detectCode('const a = 1;\r\nconst b = 2;\r\n')).toEqual({ language: 'javascript' })
  })

  it('returns an empty language for code it cannot classify', () => {
    expect(detectCode('foo {\n  bar;\n}')).toEqual({ language: '' })
  })
})

describe('fence', () => {
  it('wraps code and trims trailing whitespace', () => {
    expect(fence('a\nb\n\n', 'ts')).toBe('```ts\na\nb\n```')
  })
})
