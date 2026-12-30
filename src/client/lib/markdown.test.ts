import { describe, expect, it } from 'vitest'
import { renderMarkdown } from './markdown'

describe('safe note Markdown rendering', () => {
	it('renders headings, paragraphs, lists, code and emphasis', () => {
		const html = renderMarkdown(
			'# Title\n\nSome **bold** and *em* text.\n\n- one\n- two\n\n1. first\n2. second\n\n```ts\nconst x = 1 < 2\n```'
		)
		expect(html).toContain('<h1>Title</h1>')
		expect(html).toContain('<strong>bold</strong>')
		expect(html).toContain('<em>em</em>')
		expect(html).toContain('<ul><li>one</li><li>two</li></ul>')
		expect(html).toContain('<ol><li>first</li><li>second</li></ol>')
		expect(html).toContain('<pre><code class="language-ts">const x = 1 &lt; 2</code></pre>')
	})

	it('disables raw HTML and unsafe links', () => {
		const html = renderMarkdown(
			'<script>alert(1)</script>\n\n[x](javascript:alert(1)) [ok](https://example.com/a?b=1&c=2) [rel](./file.md) [frag](#part)'
		)
		expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
		expect(html).not.toContain('<script>')
		expect(html).not.toContain('javascript:')
		expect(html).not.toContain('href="javascript')
		expect(html).toContain('href="https://example.com/a?b=1&amp;c=2"')
		expect(html).toContain('rel="noopener noreferrer"')
		expect(html).toContain('href="./file.md"')
		expect(html).toContain('href="#part"')
	})

	it('rejects protocol-relative and backslash-prefixed links', () => {
		const html = renderMarkdown(
			'[proto](//evil.example/path) [backslash](\\\\evil.example/path) [mixed](/\\\\evil.example/path)'
		)
		expect(html).not.toContain('href=')
		expect(html).toContain('proto')
		expect(html).toContain('backslash')
		expect(html).toContain('mixed')
	})
})
