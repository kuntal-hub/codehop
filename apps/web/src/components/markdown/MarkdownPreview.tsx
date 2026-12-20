import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { rehypeSourceLines } from '@/lib/markdown/sourceLines'
import { safeComponents } from './safeComponents'

const remarkPlugins = [remarkGfm]
const rehypePlugins = [rehypeSourceLines]

/**
 * A Markdown document rendered like VS Code's preview, with the chat's safety rules: no raw HTML,
 * no unsafe links, images shown as links. Blocks carry `data-line` for scroll sync.
 */
export const MarkdownPreview = memo(function MarkdownPreview({ text }: { text: string }) {
  return (
    <div className="md-preview" data-testid="markdown-preview">
      {text.trim() === '' ? (
        <p className="text-muted">This file is empty.</p>
      ) : (
        <ReactMarkdown
          remarkPlugins={remarkPlugins}
          rehypePlugins={rehypePlugins}
          components={safeComponents}
          skipHtml
        >
          {text}
        </ReactMarkdown>
      )}
    </div>
  )
})
