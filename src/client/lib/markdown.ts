/**
 * Small, safe Markdown renderer for model notes.
 *
 * Raw HTML is always escaped (never passed through); links are limited to
 * web/mail links, fragments and relative paths. Headings, paragraphs, lists,
 * blockquotes, fenced code, inline code, emphasis, strong and links render.
 */
export function renderMarkdown(markdown: string): string {
	const lines = String(markdown).replace(/\r\n?/g, '\n').split('\n')
	const out: string[] = []
	let index = 0

	const isBlockStart = (line: string): boolean => {
		if (/^\s{0,3}(`{3,}|~{3,})/.test(line)) return true
		if (/^\s{0,3}#{1,6}(?:\s+|$)/.test(line)) return true
		if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) return true
		if (/^\s{0,3}>\s?/.test(line)) return true
		if (/^\s{0,3}(?:[-*+]|\d+[.)])\s+/.test(line)) return true
		return false
	}

	while (index < lines.length) {
		const line = lines[index]!
		if (line.trim() === '') {
			index++
			continue
		}

		const fence = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/)
		if (fence) {
			const marker = fence[1]![0]!
			const length = fence[1]!.length
			const language = fence[2]!.trim().split(/\s+/)[0] ?? ''
			const code: string[] = []
			index++
			while (index < lines.length) {
				const candidate = lines[index]!
				const closing = candidate.match(/^\s{0,3}(`{3,}|~{3,})\s*$/)
				if (closing && closing[1]![0] === marker && closing[1]!.length >= length) {
					index++
					break
				}
				code.push(candidate)
				index++
			}
			const langClass = /^[\w#+.-]+$/.test(language)
				? ` class="language-${escapeHtml(language)}"`
				: ''
			out.push(`<pre><code${langClass}>${escapeHtml(code.join('\n'))}</code></pre>`)
			continue
		}

		const heading = line.match(/^\s{0,3}(#{1,6})(?:\s+|$)(.*)$/)
		if (heading) {
			const level = heading[1]!.length
			const text = heading[2]!.replace(/\s+#+\s*$/, '')
			out.push(`<h${level}>${renderInline(text)}</h${level}>`)
			index++
			continue
		}

		if (/^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/.test(line)) {
			out.push('<hr>')
			index++
			continue
		}

		if (/^\s{0,3}>\s?/.test(line)) {
			const quote: string[] = []
			while (index < lines.length && /^\s{0,3}>\s?/.test(lines[index]!)) {
				quote.push(lines[index]!.replace(/^\s{0,3}>\s?/, ''))
				index++
			}
			out.push(`<blockquote>${renderMarkdown(quote.join('\n'))}</blockquote>`)
			continue
		}

		const unordered = line.match(/^\s{0,3}[-*+]\s+(.*)$/)
		if (unordered) {
			const items: string[] = []
			while (index < lines.length) {
				const item = lines[index]!.match(/^\s{0,3}[-*+]\s+(.*)$/)
				if (!item) break
				items.push(`<li>${renderInline(item[1]!)}</li>`)
				index++
			}
			out.push(`<ul>${items.join('')}</ul>`)
			continue
		}

		const ordered = line.match(/^\s{0,3}\d+[.)]\s+(.*)$/)
		if (ordered) {
			const items: string[] = []
			while (index < lines.length) {
				const item = lines[index]!.match(/^\s{0,3}\d+[.)]\s+(.*)$/)
				if (!item) break
				items.push(`<li>${renderInline(item[1]!)}</li>`)
				index++
			}
			out.push(`<ol>${items.join('')}</ol>`)
			continue
		}

		const paragraph: string[] = [line]
		index++
		while (index < lines.length) {
			const next = lines[index]!
			if (next.trim() === '' || isBlockStart(next)) break
			paragraph.push(next)
			index++
		}
		out.push(`<p>${renderInline(paragraph.join('\n'))}</p>`)
	}

	return out.join('\n')
}

function escapeHtml(value: string): string {
	return value
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;')
}

function safeHref(raw: string): string | null {
	const url = raw.trim().replace(/^<(.*)>$/, '$1')
	if (!url) return null
	if ([...url].some((char) => char.charCodeAt(0) <= 0x1f || char.charCodeAt(0) === 0x7f))
		return null
	// Browsers treat backslashes as slashes in URLs; reject them and any
	// protocol-relative / cross-origin form before classifying relative paths.
	if (url.includes('\\') || url.startsWith('//')) return null
	if (/^(https?:|mailto:)/i.test(url)) return url
	if (url.startsWith('#') || url.startsWith('/')) return url
	if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) return null
	return url
}

function renderInline(raw: string): string {
	let out = ''
	let index = 0
	const findClosing = (start: number, token: string): number => raw.indexOf(token, start)
	while (index < raw.length) {
		const char = raw[index]!
		if (char === '`') {
			const end = findClosing(index + 1, '`')
			if (end > index + 1) {
				out += `<code>${escapeHtml(raw.slice(index + 1, end))}</code>`
				index = end + 1
				continue
			}
		}
		if (char === '[') {
			const closeLabel = raw.indexOf('](', index + 1)
			const closeUrl = closeLabel >= 0 ? raw.indexOf(')', closeLabel + 2) : -1
			if (closeLabel > index && closeUrl > closeLabel) {
				const label = raw.slice(index + 1, closeLabel)
				const href = safeHref(raw.slice(closeLabel + 2, closeUrl))
				if (href !== null) {
					const external = /^https?:/i.test(href)
					out += `<a href="${escapeHtml(href)}"${
						external ? ' target="_blank" rel="noopener noreferrer"' : ''
					}>${renderInline(label)}</a>`
				} else {
					out += renderInline(label)
				}
				index = closeUrl + 1
				continue
			}
		}
		const strong = raw.startsWith('**', index) ? '**' : raw.startsWith('__', index) ? '__' : null
		if (strong) {
			const end = findClosing(index + 2, strong)
			if (end > index + 2) {
				out += `<strong>${renderInline(raw.slice(index + 2, end))}</strong>`
				index = end + 2
				continue
			}
		}
		if (char === '*' || char === '_') {
			const before = index === 0 ? '' : raw[index - 1]!
			const after = index + 1 >= raw.length ? '' : raw[index + 1]!
			const boundaryOk = char === '*' || (!/\w/.test(before) && !/\w/.test(after))
			if (boundaryOk && after && after !== ' ' && after !== char) {
				const end = findClosing(index + 1, char)
				if (end > index + 1 && raw[end - 1] !== ' ') {
					out += `<em>${renderInline(raw.slice(index + 1, end))}</em>`
					index = end + 1
					continue
				}
			}
		}
		if (char === '\n') {
			out += '<br>'
			index++
			continue
		}
		out += escapeHtml(char)
		index++
	}
	return out
}
