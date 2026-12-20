import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { safeComponents } from '@/components/markdown/safeComponents'

/**
 * Sanitised Markdown: rendered to React elements (no innerHTML). Raw HTML in the source is not
 * interpreted, unsafe link protocols are removed, and images are shown as links.
 */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="chat-md">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={safeComponents} skipHtml>
        {text}
      </ReactMarkdown>
    </div>
  )
})
