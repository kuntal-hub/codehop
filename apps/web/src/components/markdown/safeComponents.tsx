import type { Element, ElementContent } from 'hast'
import type { Components } from 'react-markdown'
import { CodeBlock } from '@/components/chat/CodeBlock'

function textOf(node: ElementContent): string {
  if (node.type === 'text') return node.value
  if (node.type === 'element') return node.children.map(textOf).join('')
  return ''
}

function languageOf(code: Element): string | undefined {
  const cls = code.properties.className
  const list = Array.isArray(cls) ? cls.map(String) : []
  return list.find((c) => c.startsWith('language-'))?.slice('language-'.length)
}

/**
 * Element overrides shared by chat and the Markdown preview. Used with `skipHtml` and
 * react-markdown's default urlTransform (which blanks unsafe link protocols).
 */
export const safeComponents: Components = {
  // Links open in a new tab; unsafe URLs were already blanked by react-markdown's urlTransform.
  a: ({ href, children }) =>
    href ? (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer nofollow ugc"
        className="text-link hover:underline"
      >
        {children}
      </a>
    ) : (
      <span>{children}</span>
    ),
  // Never load images: fetching a third-party URL would reveal every viewer's IP to that host.
  img: ({ src, alt }) =>
    typeof src === 'string' && src !== '' ? (
      <a
        href={src}
        target="_blank"
        rel="noopener noreferrer nofollow ugc"
        className="text-link hover:underline"
      >
        [image: {alt || src}]
      </a>
    ) : (
      <span>{alt}</span>
    ),
  // Fenced blocks are rendered whole by CodeBlock; `code` below only sees inline code. In the
  // preview the block keeps its source line (`data-line`) for scroll sync.
  pre: ({ node }) => {
    const code = node?.children.find(
      (c): c is Element => c.type === 'element' && c.tagName === 'code',
    )
    if (!code) return null
    const block = <CodeBlock code={textOf(code).replace(/\n$/, '')} language={languageOf(code)} />
    const line = node?.properties.dataLine
    return typeof line === 'number' ? <div data-line={line}>{block}</div> : block
  },
  code: ({ children }) => <code className="inline-code">{children}</code>,
}
