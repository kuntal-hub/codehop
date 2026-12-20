import { Component, memo, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { previewBlocker } from '@/lib/markdown/guard'
import { rehypeSourceLines } from '@/lib/markdown/sourceLines'
import { safeComponents } from './safeComponents'

const remarkPlugins = [remarkGfm]
const rehypePlugins = [rehypeSourceLines]

function Hint({ children }: { children: ReactNode }) {
  return <p className="text-muted">{children}</p>
}

/**
 * Last line of defence: a document the guard let through but the renderer can't handle shows a
 * hint instead of taking the whole app down. The caller keys it by text, so it retries on change.
 */
class RenderGuard extends Component<{ children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true }
  }

  override render() {
    return this.state.failed ? <Hint>This document can’t be previewed.</Hint> : this.props.children
  }
}

/**
 * A Markdown document rendered like VS Code's preview, with the chat's safety rules: no raw HTML,
 * no unsafe links, images shown as links. Blocks carry `data-line` for scroll sync.
 */
export const MarkdownPreview = memo(function MarkdownPreview({ text }: { text: string }) {
  const blocked = previewBlocker(text)
  return (
    <div className="md-preview" data-testid="markdown-preview">
      {text.trim() === '' ? (
        <Hint>This file is empty.</Hint>
      ) : blocked === 'too-large' ? (
        <Hint>This file is too large to preview.</Hint>
      ) : blocked === 'too-deep' ? (
        <Hint>This file is nested too deeply to preview.</Hint>
      ) : (
        <RenderGuard key={text}>
          <ReactMarkdown
            remarkPlugins={remarkPlugins}
            rehypePlugins={rehypePlugins}
            components={safeComponents}
            skipHtml
          >
            {text}
          </ReactMarkdown>
        </RenderGuard>
      )}
    </div>
  )
})
