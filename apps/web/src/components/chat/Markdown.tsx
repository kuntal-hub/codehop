import type { Element, ElementContent } from 'hast'
import { memo } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { CodeBlock } from './CodeBlock'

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

const components: Components = {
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
  // Fenced blocks are rendered whole by CodeBlock; `code` below only sees inline code.
  pre: ({ node }) => {
    const code = node?.children.find(
      (c): c is Element => c.type === 'element' && c.tagName === 'code',
    )
    if (!code) return null
    return <CodeBlock code={textOf(code).replace(/\n$/, '')} language={languageOf(code)} />
  },
  code: ({ children }) => <code className="inline-code">{children}</code>,
}

/**
 * Sanitised Markdown: rendered to React elements (no innerHTML). Raw HTML in the source is not
 * interpreted, unsafe link protocols are removed, and images are shown as links.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="chat-md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components} skipHtml>
        {text}
      </ReactMarkdown>
    </div>
  )
})
