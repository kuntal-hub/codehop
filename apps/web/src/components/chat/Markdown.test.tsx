import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown } from './Markdown'

const render = (text: string) => renderToStaticMarkup(<Markdown text={text} />)

describe('Markdown sanitisation', () => {
  it('does not render raw HTML', () => {
    const html = render('hi <script>alert(1)</script> <img src=x onerror=alert(1)> <b>bold</b>')
    expect(html).not.toContain('<script')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('onerror')
    expect(html).not.toContain('<b>')
  })

  it('strips javascript: and data: links', () => {
    const html = render('[click](javascript:alert(1)) [data](data:text/html;base64,PHNjcmlwdD4=)')
    expect(html).not.toMatch(/javascript:/i)
    expect(html).not.toMatch(/href="data:/i)
  })

  it('opens safe links in a new tab without opener', () => {
    const html = render('[site](https://example.com)')
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('target="_blank"')
    expect(html).toContain('noopener')
  })

  it('never renders images', () => {
    const html = render('![logo](https://tracker.example/pixel.png)')
    expect(html).not.toContain('<img')
    expect(html).toContain('[image: logo]')
  })

  it('renders fenced code as a code block with a language label', () => {
    const html = render('```ts\nconst x = 1\n```')
    expect(html).toContain('data-testid="code-block"')
    expect(html).toContain('>ts<')
    expect(html).toContain('const x = 1')
    expect(html).toContain('Copy code')
  })

  it('renders inline code and GFM features', () => {
    const html = render('use `npm i`\n\n- [x] done\n\n| a | b |\n|---|---|\n| 1 | 2 |')
    expect(html).toContain('<code class="inline-code">npm i</code>')
    expect(html).toContain('<table>')
    expect(html).toContain('type="checkbox"')
  })
})
