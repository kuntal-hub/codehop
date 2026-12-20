import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MarkdownPreview } from './MarkdownPreview'

const render = (text: string) => renderToStaticMarkup(<MarkdownPreview text={text} />)

describe('MarkdownPreview', () => {
  it('marks each block with the line it starts on', () => {
    const html = render('# Title\n\npara')
    expect(html).toContain('<h1')
    expect(html).toContain('data-line="1"')
    expect(html).toContain('data-line="3"')
    expect(html).toContain('data-testid="markdown-preview"')
  })

  it('renders GitHub tables and task lists', () => {
    expect(render('| a | b |\n|---|---|\n| 1 | 2 |')).toContain('<table')
    const task = render('- [x] done')
    expect(task).toContain('type="checkbox"')
    expect(task).toContain('checked')
    expect(task).toContain('disabled')
  })

  it('is sanitised like chat: no raw HTML, unsafe links or images', () => {
    const html = render(
      'hi <script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n![logo](https://tracker.example/p.png)',
    )
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<img')
    expect(html).not.toMatch(/javascript:/i)
    expect(html).toContain('[image: logo]')
  })

  it('keeps the line of a fenced code block', () => {
    const html = render('text\n\n```ts\nconst x = 1\n```')
    expect(html).toContain('data-testid="code-block"')
    expect(html).toContain('data-line="3"')
  })

  it('shows a hint instead of rendering a document nested too deeply to parse', () => {
    const html = render('>'.repeat(10000) + ' x')
    expect(html).toContain('nested too deeply to preview')
    expect(html).not.toContain('<blockquote')
  })

  it('says when the file is empty', () => {
    expect(render('')).toContain('This file is empty.')
    expect(render('  \n ')).toContain('This file is empty.')
  })
})
