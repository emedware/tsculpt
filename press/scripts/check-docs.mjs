// check:docs — spec coverage, locale page parity, pending translations,
// stale references to moved docs/ paths (all tracked text files), demo/page
// parity, manifest freshness (demo set + version), versioned WASM assets,
// nav/sidebar link targets, multi-capability demo associations, and static
// redirect targets/cycles. Every failure names the item.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pressDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const rootDir = resolve(pressDir, '..')
const failures = []
const fail = (msg) => failures.push(msg)

const read = (p) => readFileSync(p, 'utf8')
const sha256 = (text) => createHash('sha256').update(text).digest('hex')

function walk(dir, exts) {
	const out = []
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		if (['node_modules', '.vitepress', 'public', 'cache', 'dist'].includes(entry.name)) continue
		const full = join(dir, entry.name)
		if (entry.isDirectory()) out.push(...walk(full, exts))
		else if (!exts || exts.some((e) => entry.name.endsWith(e))) out.push(full)
	}
	return out.sort()
}

// --- Spec coverage -------------------------------------------------------
const specsDir = join(rootDir, 'openspec/specs')
const capabilities = readdirSync(specsDir, { withFileTypes: true })
	.filter((d) => d.isDirectory())
	.map((d) => d.name)
	.sort()
// Capabilities can also be declared by active or archived change delta specs
// before they land in openspec/specs/; accept spec-map entries for those so
// the map can be kept archive-ready and survive the archive step.
const changesDir = join(rootDir, 'openspec/changes')
const deltaCapabilities = new Set()
if (existsSync(changesDir)) {
	for (const specFile of walk(changesDir, ['.md'])) {
		const rel = relative(changesDir, specFile).split(/[\\/]/).join('/')
		const match = rel.match(/(?:^|\/)specs\/([^/]+(?:\/[^/]+)*)\/spec\.md$/)
		if (!match) continue
		const parts = match[1].split('/')
		deltaCapabilities.add(parts[parts.length - 1])
	}
}
const declaredCapabilities = new Set([...capabilities, ...deltaCapabilities])
const specMapPath = join(pressDir, 'spec-map.json')
if (!existsSync(specMapPath)) fail('press/spec-map.json is missing')
const specMap = existsSync(specMapPath) ? JSON.parse(read(specMapPath)) : {}
for (const cap of capabilities)
	if (!specMap[cap]) fail(`capability ${cap} has no entry in press/spec-map.json`)
for (const [cap, entry] of Object.entries(specMap)) {
	if (!declaredCapabilities.has(cap)) fail(`spec-map.json names unknown capability ${cap}`)
	for (const page of entry.pages ?? []) {
		if (!existsSync(join(pressDir, page))) fail(`${cap}: mapped page missing: ${page}`)
		const zhPage = page.replace(/^docs\//, 'zh-Hans/docs/')
		if (!existsSync(join(pressDir, zhPage)))
			fail(`${cap}: mapped page missing in zh-Hans: ${zhPage}`)
	}
	if (!entry.pages?.length) fail(`${cap}: spec-map entry names no pages`)
	// Traceability is provided by this map itself: visible spec links on
	// mapped pages are optional (kept only where useful to readers), so
	// coverage above (capability declared + mapped pages exist in both
	// locales) is the enforced contract, not a link on the page.
}

// --- Locale page parity + pending translations ---------------------------
const pageSet = (base) =>
	new Set(walk(base, ['.md']).map((f) => relative(base, f).split(/[\\/]/).join('/')))
const enPages = new Set([...pageSet(pressDir)].filter((p) => !p.startsWith('zh-Hans/')))
const zhPages = pageSet(join(pressDir, 'zh-Hans'))
for (const page of enPages)
	if (!zhPages.has(page)) fail(`page ${page} exists in English but not in zh-Hans`)
for (const page of zhPages)
	if (!enPages.has(page)) fail(`page zh-Hans/${page} exists but has no English counterpart`)
const pending = []
for (const file of walk(join(pressDir, 'zh-Hans'), ['.md']))
	if (/^translationPending:\s*true\s*$/m.test(read(file))) pending.push(relative(pressDir, file))
if (pending.length) console.log(`check:docs: translationPending pages:\n  ${pending.join('\n  ')}`)

// --- Stale references to moved paths -------------------------------------
// Built dynamically so this script does not flag itself.
const oldDocs = 'do' + 'cs/'
const movedNames = [
	'benchmarks.md',
	'builders.md',
	'dsl.md',
	'geometry-backend-optimizations.md',
	'geometry-model.md',
	'missing.md',
]
const stalePatterns = movedNames.map(
	(n) => new RegExp(`(^|[^\\w/-])${oldDocs}${n.replace(/\./g, '\\.')}`)
)
const TEXT_EXTS = [
	'.md',
	'.ts',
	'.mts',
	'.js',
	'.mjs',
	'.cjs',
	'.json',
	'.yaml',
	'.yml',
	'.vue',
	'.txt',
]
const GENERATED_PREFIXES = [
	'press/.vitepress/cache/',
	'press/.vitepress/dist/',
	'press/public/demos/',
	'node_modules/',
]
function trackedTextFiles() {
	try {
		const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
			cwd: rootDir,
			encoding: 'utf8',
		})
		return out
			.split('\n')
			.filter((f) => f && TEXT_EXTS.some((e) => f.endsWith(e)))
			.filter((f) => !GENERATED_PREFIXES.some((p) => f.startsWith(p)))
			.filter((f) => existsSync(join(rootDir, f)))
	} catch {
		return []
	}
}
const scanFiles = trackedTextFiles()
if (!scanFiles.length) fail('check:docs could not list tracked files for the stale-path scan')
// These manifests use press-relative paths validated against the locale trees below.
const pressManifests = new Set(['press/spec-map.json', 'press/redirects.json'])
const isNormativeSpec = (relFile) =>
	/^openspec\/specs\/.+\/spec\.md$/.test(relFile) ||
	/^openspec\/changes\/(?:archive\/)?[^/]+\/specs\/.+\/spec\.md$/.test(relFile)
const describesRelocation = (line, index, length) => {
	const before = line.slice(Math.max(0, index - 50), index)
	const after = line.slice(index + length, index + length + 60)
	return (
		(/\bmove(?:s|d|ing)?\b/i.test(before) && /\bto\b/i.test(after)) ||
		/\b(?:SHALL\s+)?move(?:s|d)?\s+(?:in)?to\b/i.test(after)
	)
}
for (const relFile of scanFiles) {
	const file = join(rootDir, relFile)
	const text = read(file)
	const lines = text.split('\n')
	// Plain-text mentions of a moved old path fail everywhere except normative
	// spec prose (active deltas, archived deltas and main specs) where the
	// matched path itself is described as moving (for example "the backlog file
	// SHALL move to openspec/"); live files (README, config, code, published
	// pages) and non-relocation spec text are fully scanned.
	for (let lineIndex = 0; !pressManifests.has(relFile) && lineIndex < lines.length; lineIndex++) {
		const line = lines[lineIndex]
		for (let i = 0; i < stalePatterns.length; i++) {
			const match = stalePatterns[i].exec(line)
			if (!match) continue
			if (isNormativeSpec(relFile) && describesRelocation(line, match.index, match[0].length))
				continue
			fail(
				`stale reference to moved path ${oldDocs}${movedNames[i]} in ${relFile}:${lineIndex + 1}`
			)
		}
	}
	// Resolve relative Markdown links against the file that contains them, so a
	// broken sibling or ../ link in moved/root Markdown (openspec/missing.md,
	// README, published pages) fails rather than only matching ../docs/ paths.
	if (relFile.endsWith('.md')) {
		let fence = null
		for (let lineIndex = 0; lineIndex < lines.length; lineIndex++) {
			const line = lines[lineIndex]
			const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/)
			if (fenceMatch) {
				if (!fence) fence = fenceMatch[1][0]
				else if (fenceMatch[1][0] === fence) fence = null
				continue
			}
			if (fence) continue
			const prose = line.replace(/`+[^`]*`+/g, '')
			for (const m of prose.matchAll(/!?\[[^\]]*\]\(([^)]+)\)/g)) {
				let raw = m[1].trim()
				if (!raw) continue
				if (raw.startsWith('<')) {
					const end = raw.indexOf('>')
					if (end < 0) continue
					raw = raw.slice(1, end)
				} else {
					raw = raw.split(/\s+/)[0]
				}
				if (!raw || /^(https?:|mailto:|#|\/\/|\/)/.test(raw) || raw.includes('${')) continue
				const target = raw.split('#')[0].split('?')[0]
				if (!target) continue
				let decoded = target
				try {
					decoded = decodeURIComponent(target)
				} catch {
					// Keep the raw target so the existence check still reports it.
				}
				const resolved = resolve(dirname(file), decoded)
				// Bundled skills link to the API reference generated at
				// install/package time, not a file tracked in this repository.
				if (
					/^skills\/tsculpt-[\w-]+\/api-reference\.md$/.test(
						relative(rootDir, resolved).split(/[\\/]/).join('/')
					)
				)
					continue
				if (!existsSync(resolved))
					fail(
						`broken relative link ${m[1].trim()} in ${relFile}:${lineIndex + 1} resolves to ${relative(rootDir, resolved).split(/[\\/]/).join('/')}`
					)
			}
		}
	}
	// Published pages must not carry planned-work/backlog references.
	// Curated phrases only: implemented behaviour that legitimately uses
	// words like "deferred"/"queued" at runtime (benchmarks, scenarios)
	// must not false-positive.
	if (
		relFile.startsWith('press/docs/') ||
		relFile.startsWith('press/zh-Hans/docs/') ||
		relFile === 'press/index.md' ||
		relFile === 'press/zh-Hans/index.md'
	) {
		if (text.includes('plans/' + 'TODO'))
			fail(`published page ${relFile} references planned work at plans/TODO`)
		if (text.includes('openspec/missing.md'))
			fail(`published page ${relFile} references the openspec backlog (openspec/missing.md)`)
		if (/\]\(missing\.md\)/.test(text)) fail(`published page ${relFile} links to moved missing.md`)
		const deferredPatterns = [
			/complexity debt/i,
			/deferred without measured need/i,
			/stay(s)? deferred\b/i,
			/deferred until/i,
			/^## Deferred\b/m,
			/follow-up:/i,
			/follow-up is opened/i,
			/retained for now/i,
			/queued [a-z-]* evaluation/i,
			/future work/i,
		]
		for (const pattern of deferredPatterns)
			if (pattern.test(text))
				fail(`published page ${relFile} carries deferred/planned-work text matching ${pattern}`)
		// Residual spec-copy scan: reader pages explain behaviour in prose;
		// normative requirement/scenario markers belong in openspec/ only.
		// (A scan cannot judge prose quality, but it catches copied blocks.)
		const specCopyPatterns = [
			/\bSHALL\b/,
			/\bwill\b/,
			/\bGIVEN\b/,
			/^#{1,6}\s+.*\brequirements?\b/im,
			/^#{2,4}\s+(Requirement|Scenario):/m,
			/\bScenario\s*:/,
			/\*\*(GIVEN|WHEN|THEN|AND)\*\*/,
			/^- [^:\n]{3,90}: when /m,
			/Normative sources?:/,
			/规范要求（原文）/,
			/下文为规范要求原文/,
			// Traceability now lives in press/spec-map.json, not in visible
			// per-page links back to the spec.
			/link(s|ed)? back to (the )?(its )?(normative\s+)?(OpenSpec\s+)?(spec|capabilit)/i,
			/每个页面都会链接回/,
			/链接回其覆盖的规范/,
		]
		for (const pattern of specCopyPatterns)
			if (pattern.test(text))
				fail(`published page ${relFile} carries copied spec text matching ${pattern}`)
	}
}

// --- Demo/page parity -----------------------------------------------------
const demosDir = join(pressDir, 'demos')
const demoFiles = readdirSync(demosDir)
	.filter((f) => f.endsWith('.sculpt.ts'))
	.sort()
const allPages = [
	...walk(join(pressDir, 'docs'), ['.md']),
	...walk(join(pressDir, 'zh-Hans'), ['.md']),
	join(pressDir, 'index.md'),
]
const references = [] // {demo name, page rel to press}
for (const page of allPages) {
	const text = read(page)
	const rel = relative(pressDir, page)
	for (const m of text.matchAll(/<<< @\/demos\/([\w-]+)\.sculpt\.ts/g))
		references.push({ name: m[1], page: rel })
	for (const m of text.matchAll(/<Demo name="([\w-]+)"/g))
		references.push({ name: m[1], page: rel })
}
for (const file of demoFiles) {
	const name = file.replace(/\.sculpt\.ts$/, '')
	if (!references.some((r) => r.name === name)) fail(`demo ${file} is not referenced by any page`)
}
for (const r of references)
	if (!demoFiles.includes(`${r.name}.sculpt.ts`))
		fail(`page ${r.page} references missing demo ${r.name}.sculpt.ts`)
// A demo shown on a mapped page must belong to at least one capability
// mapped to that page (a page may cover several capabilities; association
// is by set membership, independent of capability order).
const pageToCaps = new Map()
for (const [cap, entry] of Object.entries(specMap))
	for (const page of entry.pages ?? []) {
		if (!pageToCaps.has(page)) pageToCaps.set(page, new Set())
		pageToCaps.get(page).add(cap)
	}
const capsOf = (page) => pageToCaps.get(page.replace(/^zh-Hans\//, '')) ?? new Set()
for (const r of references) {
	const caps = capsOf(r.page)
	if (![...caps].some((cap) => (specMap[cap].demos ?? []).includes(r.name)))
		fail(
			caps.size
				? `demo ${r.name} shown on ${r.page} (capabilities ${[...caps].join(', ')}) is not mapped to any of them in spec-map.json`
				: `demo ${r.name} shown on ${r.page} has no mapped capability in spec-map.json`
		)
}
for (const [cap, entry] of Object.entries(specMap))
	for (const demo of entry.demos ?? [])
		if (!references.some((r) => r.name === demo && capsOf(r.page).has(cap)))
			fail(`spec-map demo ${demo} for ${cap} is not shown on any page mapped to ${cap}`)

// --- Static redirects ------------------------------------------------------
// press/redirects.json records old -> new page for both locales. Every
// target must be a real page (in the same locale), no redirect may point
// at another redirect (chain/cycle), and the source must not itself be a
// live page.
const redirectsPath = join(pressDir, 'redirects.json')
if (!existsSync(redirectsPath)) {
	fail('press/redirects.json is missing')
} else {
	const { redirects } = JSON.parse(read(redirectsPath))
	const byFrom = new Map()
	for (const { from, to } of redirects ?? []) {
		if (byFrom.has(from)) fail(`redirect ${from} is declared more than once`)
		byFrom.set(from, to)
	}
	for (const { from, to } of redirects ?? []) {
		if (existsSync(join(pressDir, from)))
			fail(`redirect source ${from} still exists as a live page`)
		if (byFrom.has(to))
			fail(
				`redirect ${from} -> ${to} forms a chain/cycle; targets must resolve directly to real content`
			)
		for (const prefix of ['', 'zh-Hans/']) {
			if (!existsSync(join(pressDir, prefix, to)))
				fail(`redirect ${prefix}${from}: target missing in ${prefix || 'en'}: ${to}`)
		}
	}
}

// --- Manifest freshness + assets ------------------------------------------
const manifestPath = join(pressDir, 'demos.gen.json')
if (!existsSync(manifestPath)) {
	fail('press/demos.gen.json is missing — run npm run build-demos in press/')
} else {
	const manifest = JSON.parse(read(manifestPath))
	const assetRoot = join(pressDir, 'public', manifest.assetDir)
	const rootPkg = JSON.parse(read(join(rootDir, 'package.json')))
	if (manifest.version !== rootPkg.version)
		fail(
			`manifest version ${manifest.version} does not match root package version ${rootPkg.version} — rebuild demos`
		)
	if (manifest.assetDir !== `/demos/${manifest.key}`)
		fail(`manifest assetDir ${manifest.assetDir} does not match its key /demos/${manifest.key}`)
	const manifestNames = (manifest.demos ?? []).map((d) => d.name).sort()
	const fileNames = demoFiles.map((f) => f.replace(/\.sculpt\.ts$/, '')).sort()
	if (JSON.stringify(manifestNames) !== JSON.stringify(fileNames))
		fail(
			`manifest demos [${manifestNames.join(', ')}] do not match press/demos files [${fileNames.join(', ')}] — run npm run build-demos`
		)
	for (const demo of manifest.demos ?? []) {
		const sourcePath = join(pressDir, demo.source)
		if (!existsSync(sourcePath)) {
			fail(`manifest demo ${demo.name}: source missing: ${demo.source}`)
			continue
		}
		if (sha256(read(sourcePath)) !== demo.sourceHash)
			fail(`manifest demo ${demo.name}: source hash mismatch for ${demo.source} — rebuild demos`)
		if (!existsSync(join(assetRoot, demo.entry)))
			fail(`manifest demo ${demo.name}: built entry missing: ${manifest.assetDir}/${demo.entry}`)
	}
	if (!existsSync(join(assetRoot, manifest.boot)))
		fail(`manifest boot entry missing: ${manifest.assetDir}/${manifest.boot}`)
	for (const wasm of ['ts_csg_bg.wasm', 'ts_extrude_bg.wasm', 'clipper2z.wasm'])
		if (!existsSync(join(assetRoot, wasm)))
			fail(`demo WASM missing beside chunks: ${manifest.assetDir}/${wasm}`)
}

// --- Site config invariants + nav/sidebar link targets ---------------------
const configPath = join(pressDir, '.vitepress/config.mts')
if (!existsSync(configPath)) {
	fail('.vitepress/config.mts is missing')
} else {
	const configText = read(configPath)
	if (!configText.includes("base: '/'")) fail(".vitepress/config.mts must declare base: '/'")
	if (configText.includes('spec-map.json'))
		fail('.vitepress/config.mts must not build the Guide sidebar from spec-map.json')
	if (!configText.includes('redirects.json'))
		fail('.vitepress/config.mts must emit static redirects from redirects.json')
	// Sidebar structure is validated from the generated item list, not by
	// searching for substrings (which comments could satisfy): the ${p}
	// locale prefixes, the ordered section labels, and every item slug
	// (expanded per locale) must check out.
	if (!configText.includes("zh ? '/zh-Hans/docs' : '/docs'"))
		fail('.vitepress/config.mts sidebar must define the locale prefixes (p) for both locales')
	const sectionLabels = [...configText.matchAll(/text:\s*zh \? '[^']*' : '([^']*)'/g)].map(
		(m) => m[1]
	)
	if (!sectionLabels.length) fail('.vitepress/config.mts sidebar declares no localized sections')
	else {
		if (sectionLabels[0] !== 'Start here')
			fail(
				`.vitepress/config.mts Guide must start with the Start here section, got "${sectionLabels[0]}"`
			)
		if (sectionLabels[sectionLabels.length - 1] !== 'Internals')
			fail(
				`.vitepress/config.mts Guide must end with the Internals section, got "${sectionLabels[sectionLabels.length - 1]}"`
			)
	}
	const sidebarSlugs = [...configText.matchAll(/item\('[^']*',\s*'[^']*',\s*'(\w[\w-]*)'\)/g)].map(
		(m) => m[1]
	)
	if (!sidebarSlugs.length) fail('.vitepress/config.mts sidebar declares no items')
	else if (sidebarSlugs[0] !== 'quickstart')
		fail(`.vitepress/config.mts Guide sidebar must start with quickstart, got "${sidebarSlugs[0]}"`)
	for (const slug of sidebarSlugs) {
		if (!existsSync(join(pressDir, 'docs', `${slug}.md`)))
			fail(`sidebar item "${slug}" has no page: docs/${slug}.md`)
		if (!existsSync(join(pressDir, 'zh-Hans/docs', `${slug}.md`)))
			fail(`sidebar item "${slug}" has no page: zh-Hans/docs/${slug}.md`)
	}
	const rawLinks = [
		...configText.matchAll(/link:\s*`([^`]+)`/g),
		...configText.matchAll(/link:\s*'([^']+)'/g),
	].map((m) => m[1])
	for (const raw of rawLinks) {
		if (/^https?:\/\//.test(raw)) continue
		for (const prefix of ['', '/zh-Hans']) {
			const expanded = raw.replaceAll('${prefix}', prefix).split('#')[0].replace(/\/$/, '')
			if (!expanded) continue
			if (expanded.includes('${')) {
				// The sidebar helper's `${p}/${page}` template is validated
				// per-locale via the item slugs above; any other unresolved
				// template must fail rather than be silently skipped.
				if (raw !== '${p}/${page}')
					fail(`config link "${raw}" could not be expanded for validation`)
				continue
			}
			const rel = expanded.replace(/^\//, '')
			const asPage = join(pressDir, `${rel}.md`)
			const asIndex = join(pressDir, rel, 'index.md')
			if (!existsSync(asPage) && !existsSync(asIndex))
				fail(`config link "${raw}" (expanded "${expanded}") has no page: ${rel}.md`)
		}
	}
}

if (failures.length) {
	console.error('check:docs FAILED:')
	for (const failure of failures) console.error(`  ${failure}`)
	process.exit(1)
}
console.log(
	`check:docs: ${capabilities.length} capabilities mapped, en/zh-Hans page sets equal (${enPages.size} pages), ${demoFiles.length} demos referenced, manifest fresh`
)
