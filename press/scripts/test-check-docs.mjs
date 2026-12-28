// test:check-docs — regression tests for check-docs.mjs run against a
// self-contained temporary fixture repository. Covers broken sibling links,
// stale moved paths outside relocation prose, relocation prose accepted in
// active/main/archived specs, stale nav targets and a simulated archived
// layout of this change.
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const pressDir = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const checkDocsSource = readFileSync(join(pressDir, 'scripts/check-docs.mjs'), 'utf8')
const tmpBase = '/tmp/opencode'
mkdirSync(tmpBase, { recursive: true })
const root = mkdtempSync(join(tmpBase, 'press-check-docs-'))
const old = 'do' + 'cs/'

const write = (rel, content) => {
	const full = join(root, rel)
	mkdirSync(dirname(full), { recursive: true })
	writeFileSync(full, content)
}

const runCheck = () =>
	spawnSync(process.execPath, [join(root, 'press/scripts/check-docs.mjs')], {
		cwd: root,
		encoding: 'utf8',
	})

try {
	// Minimal repository satisfying all check:docs invariants.
	write('package.json', JSON.stringify({ version: '0.0.0' }))
	write('README.md', '# Fixture\n')
	write(
		'openspec/missing.md',
		'# Backlog\n\n[bench](../press/docs/benchmarks.md#parity-protocol)\n'
	)
	write(
		'openspec/specs/demo/spec.md',
		`# Demo\n\nThe files under \`${old}\` SHALL move to \`press/docs/\` and \`${old}dsl.md\` SHALL move to \`press/docs/dsl.md\`.\n`
	)
	write(
		'openspec/changes/add-demo/specs/demo-cap/spec.md',
		`# Active delta\n\n\`${old}missing.md\` SHALL move to \`openspec/missing.md\`.\n`
	)
	write(
		'openspec/changes/archive/2026-01-01-add-demo/specs/demo-cap/spec.md',
		`# Archived delta\n\n\`${old}benchmarks.md\` SHALL move to \`press/docs/benchmarks.md\`.\n`
	)
	write('press/index.md', '# Home\n')
	write('press/demos/.gitkeep', '')
	write('press/docs/demo.md', '# Demo\n\nMapped to [spec](../../openspec/specs/demo/spec.md).\n')
	write('press/docs/benchmarks.md', '# Benchmarks\n\n[Demo](./demo.md)\n')
	write('press/docs/dsl.md', '# DSL\n')
	write('press/zh-Hans/index.md', '# 首页\n')
	write('press/zh-Hans/docs/demo.md', '# 演示\n\n[English](../../docs/demo.md)\n')
	write('press/zh-Hans/docs/benchmarks.md', '# 基准测试\n\n[英文版](../../docs/benchmarks.md)\n')
	write('press/zh-Hans/docs/dsl.md', '# DSL\n')
	write('press/docs/quickstart.md', '# Quickstart\n')
	write('press/zh-Hans/docs/quickstart.md', '# 快速开始\n')
	write(
		'press/spec-map.json',
		JSON.stringify({ demo: { title: 'demo', pages: ['docs/demo.md'], demos: [] } }, null, 2)
	)
	write(
		'press/demos.gen.json',
		JSON.stringify(
			{ version: '0.0.0', key: 'test', assetDir: '/demos/test', boot: 'boot.js', demos: [] },
			null,
			2
		)
	)
	for (const asset of ['boot.js', 'ts_csg_bg.wasm', 'ts_extrude_bg.wasm', 'clipper2z.wasm'])
		write(`press/public/demos/test/${asset}`, '')
	write(
		'press/.vitepress/config.mts',
		`// redirects.json drives static redirects
function sidebar(zh) {
	const p = zh ? '/zh-Hans/docs' : '/docs'
	const item = (en, zhText, page) => ({ text: zh ? zhText : en, link: \`\${p}/\${page}\` })
	return [
		{ text: zh ? '从这里开始' : 'Start here', items: [item('Quickstart', '快速开始', 'quickstart')] },
		{ text: zh ? '内部实现' : 'Internals', items: [item('Demo', '演示', 'demo')] },
	]
}
export default { base: '/', themeConfig: { nav: [{ text: 'Demo', link: '/docs/demo' }], sidebar: sidebar(false) } }
`
	)
	write('press/redirects.json', JSON.stringify({ redirects: [] }))
	write('press/scripts/check-docs.mjs', checkDocsSource)
	write(
		'openspec/changes/archive/2026-12-27-demo-docs/specs/press-documentation/spec.md',
		`# Archived normative spec\n\nThe files under \`${old}\` SHALL move to \`press/docs/\`, including \`${old}missing.md\` which SHALL move to \`openspec/missing.md\`.\n`
	)

	execFileSync('git', ['init', '-q'], { cwd: root })
	execFileSync('git', ['add', '-A'], { cwd: root })

	const baseline = runCheck()
	if (baseline.status !== 0) {
		throw new Error(`baseline fixture failed:\n${baseline.stdout}\n${baseline.stderr}`)
	}
	console.log('ok baseline fixture passes (active/main/archived relocation prose accepted)')

	// Traceability lives in spec-map.json: a mapped page without a visible
	// spec link passes, while unmapped capabilities / missing pages fail.
	{
		const demoPage = join(root, 'press/docs/demo.md')
		const original = readFileSync(demoPage, 'utf8')
		writeFileSync(demoPage, '# Demo\n\nNo visible spec link here.\n')
		const noLink = runCheck()
		if (noLink.status !== 0)
			throw new Error(
				`mapped page without visible spec link should pass:\n${noLink.stdout}\n${noLink.stderr}`
			)
		console.log('ok mapped page without visible spec link passes (map is traceability)')
		for (const marker of [
			'Copied SHALL text.',
			'This will return a mesh.',
			'**GIVEN** a box',
			'- **AND** the result is closed',
			'### Requirement: Closed results',
			'## Requirements',
			'Scenario: Closed results',
			'- Closed result: when a box is cut, the result is closed.',
			'Each page links back to its spec.',
		]) {
			writeFileSync(demoPage, `# Demo\n\nNo visible spec link here.\n\n${marker}\n`)
			const copied = runCheck()
			const copiedOut = `${copied.stdout}\n${copied.stderr}`
			if (copied.status === 0 || !copiedOut.includes('copied spec text'))
				throw new Error(
					`copied spec marker "${marker}" on published page should fail:\n${copiedOut}`
				)
			console.log(`ok residual spec marker rejected: ${marker.slice(0, 40)}`)
		}
		// The home/index pages are scanned for stale link-back copy too.
		const indexPage = join(root, 'press/index.md')
		const indexOriginal = readFileSync(indexPage, 'utf8')
		writeFileSync(
			indexPage,
			'# Home\n\nEach page links back to the normative OpenSpec capability it covers.\n'
		)
		const indexRun = runCheck()
		const indexOut = `${indexRun.stdout}\n${indexRun.stderr}`
		if (indexRun.status === 0 || !indexOut.includes('copied spec text'))
			throw new Error(`stale link-back copy on index page should fail:\n${indexOut}`)
		console.log('ok stale link-back copy on index page rejected')
		writeFileSync(indexPage, indexOriginal)
		writeFileSync(demoPage, original)
		write('openspec/specs/orphan/spec.md', '# Orphan\n')
		const orphan = runCheck()
		const orphanOut = `${orphan.stdout}\n${orphan.stderr}`
		if (orphan.status === 0 || !orphanOut.includes('orphan'))
			throw new Error(`unmapped capability should fail:\n${orphanOut}`)
		console.log('ok unmapped capability rejected')
		rmSync(join(root, 'openspec/specs/orphan'), { recursive: true, force: true })
	}

	const cases = [
		{
			name: 'broken sibling link in moved Markdown',
			file: 'openspec/missing.md',
			from: '[bench](../press/docs/benchmarks.md#parity-protocol)',
			to: '[bench](benchmarks.md#parity-protocol)',
			expect: ['broken relative link', 'openspec/missing.md', 'resolves to openspec/benchmarks.md'],
		},
		{
			name: 'stale plain path outside relocation prose',
			file: 'README.md',
			from: '# Fixture\n',
			to: `# Fixture\n\nSee \`${old}dsl.md\`.\n`,
			expect: ['stale reference to moved path', 'README.md'],
		},
		{
			name: 'stale plain path inside archived spec without relocation',
			file: 'openspec/changes/archive/2026-01-01-add-demo/specs/demo-cap/spec.md',
			from: `\`${old}benchmarks.md\` SHALL move to \`press/docs/benchmarks.md\`.`,
			to: `See \`${old}benchmarks.md\` for details.`,
			expect: ['stale reference to moved path', 'archive/2026-01-01-add-demo'],
		},
		{
			name: 'stale relative link in main spec',
			file: 'openspec/specs/demo/spec.md',
			from: `The files under \`${old}\` SHALL move to \`press/docs/\` and \`${old}dsl.md\` SHALL move to \`press/docs/dsl.md\`.`,
			to: `The files under \`${old}\` SHALL move to \`press/docs/\` and \`${old}dsl.md\` SHALL move to \`press/docs/dsl.md\`. [old](../../../${old}benchmarks.md)`,
			expect: [
				'broken relative link',
				'openspec/specs/demo/spec.md',
				`resolves to ${old}benchmarks.md`,
			],
		},
		{
			name: 'broken sidebar slug',
			file: 'press/.vitepress/config.mts',
			from: "item('Quickstart', '快速开始', 'quickstart')",
			to: "item('Quickstart', '快速开始', 'nope')",
			expect: ['sidebar item "nope"', 'docs/nope.md'],
		},
		{
			name: 'sidebar does not start with quickstart',
			file: 'press/.vitepress/config.mts',
			from: "item('Quickstart', '快速开始', 'quickstart')",
			to: "item('Quickstart', '快速开始', 'demo')",
			expect: ['must start with quickstart'],
		},
		{
			name: 'stale nav target',
			file: 'press/.vitepress/config.mts',
			from: "link: '/docs/demo'",
			to: "link: '/docs/missing'",
			expect: ['config link "/docs/missing"', `has no page: ${old}missing.md`],
		},
	]

	for (const testCase of cases) {
		const original = readFileSync(join(root, testCase.file), 'utf8')
		if (!original.includes(testCase.from))
			throw new Error(`${testCase.name}: fixture mutation source not found in ${testCase.file}`)
		writeFileSync(join(root, testCase.file), original.replace(testCase.from, testCase.to))
		try {
			const result = runCheck()
			const output = `${result.stdout}\n${result.stderr}`
			if (result.status === 0)
				throw new Error(`${testCase.name}: expected check-docs to fail, got success:\n${output}`)
			for (const needle of testCase.expect)
				if (!output.includes(needle))
					throw new Error(`${testCase.name}: output missing "${needle}":\n${output}`)
			console.log(`ok ${testCase.name}`)
		} finally {
			writeFileSync(join(root, testCase.file), original)
		}
	}

	// --- Multi-capability page demos + redirect validation -----------------
	const restore = (rel) => write(rel, readFileSync(join(root, rel), 'utf8'))
	const saved = {}
	for (const rel of [
		'press/spec-map.json',
		'press/demos.gen.json',
		'press/docs/demo.md',
		'press/docs/benchmarks.md',
		'press/redirects.json',
		'press/index.md',
	])
		saved[rel] = readFileSync(join(root, rel), 'utf8')
	const setSpecMap = (map) => write('press/spec-map.json', JSON.stringify(map, null, 2))
	try {
		// A demo on a page mapped to two capabilities, registered under the
		// second one, is accepted regardless of capability order.
		write('openspec/specs/demo2/spec.md', '# Demo2\n')
		write('openspec/specs/unrelated/spec.md', '# Unrelated\n')
		writeFileSync(
			join(root, 'press/docs/demo.md'),
			`${saved['press/docs/demo.md']}\n[demo2](../../openspec/specs/demo2/spec.md)\n`
		)
		write('press/docs/other.md', '# Other\n\n[unrelated](../../openspec/specs/unrelated/spec.md)\n')
		write('press/zh-Hans/docs/other.md', '# 其他\n')
		const demoSource = 'export default () => {}\n'
		write('press/demos/shared-demo.sculpt.ts', demoSource)
		write('press/public/demos/test/shared-demo.js', '')
		const manifest = JSON.parse(saved['press/demos.gen.json'])
		manifest.demos = [
			{
				name: 'shared-demo',
				source: 'demos/shared-demo.sculpt.ts',
				sourceHash: createHash('sha256').update(demoSource).digest('hex'),
				entry: 'shared-demo.js',
			},
		]
		write('press/demos.gen.json', JSON.stringify(manifest, null, 2))
		writeFileSync(
			join(root, 'press/docs/demo.md'),
			`${readFileSync(join(root, 'press/docs/demo.md'), 'utf8')}\n<Demo name="shared-demo" />\n`
		)
		const multi = {
			demo2: { title: 'demo2', pages: ['docs/demo.md'], demos: ['shared-demo'] },
			demo: { title: 'demo', pages: ['docs/demo.md'], demos: [] },
			unrelated: { title: 'unrelated', pages: ['docs/other.md'], demos: [] },
		}
		setSpecMap(multi)
		let result = runCheck()
		if (result.status !== 0)
			throw new Error(
				`multi-capability demo (reversed order) should pass:\n${result.stdout}\n${result.stderr}`
			)
		console.log('ok demo on multiply-mapped page accepted regardless of capability order')
		// Registered only for an unrelated page: must fail naming page + demo.
		setSpecMap({
			...multi,
			demo2: { ...multi.demo2, demos: [] },
			unrelated: {
				title: 'unrelated',
				pages: [`docs/${'bench' + 'marks.md'}`],
				demos: ['shared-demo'],
			},
		})
		result = runCheck()
		let output = `${result.stdout}\n${result.stderr}`
		if (
			result.status === 0 ||
			!output.includes('shared-demo') ||
			!output.includes('docs/demo.md') ||
			!output.includes('not mapped')
		)
			throw new Error(`unrelated demo association should fail naming page/demo:\n${output}`)
		console.log('ok demo registered only for unrelated page rejected')
		// A demo on a page with zero mapped capabilities must also fail.
		writeFileSync(
			join(root, 'press/index.md'),
			`${saved['press/index.md']}\n<Demo name="shared-demo" />\n`
		)
		result = runCheck()
		output = `${result.stdout}\n${result.stderr}`
		if (
			result.status === 0 ||
			!output.includes('shared-demo') ||
			!output.includes('index.md') ||
			!output.includes('no mapped capability')
		)
			throw new Error(`demo on unmapped page should fail naming page/demo:\n${output}`)
		console.log('ok demo on page with no mapped capabilities rejected')
		writeFileSync(join(root, 'press/index.md'), saved['press/index.md'])
		setSpecMap(multi)
		// Redirects: missing target and cycle/chain are rejected.
		for (const [name, redirects, needle] of [
			[
				'redirect to missing target',
				[{ from: 'docs/old.md', to: 'docs/nope.md' }],
				'target missing',
			],
			[
				'redirect cycle',
				[
					{ from: 'docs/a.md', to: 'docs/b.md' },
					{ from: 'docs/b.md', to: 'docs/a.md' },
				],
				'chain/cycle',
			],
		]) {
			write('press/redirects.json', JSON.stringify({ redirects }))
			result = runCheck()
			output = `${result.stdout}\n${result.stderr}`
			if (result.status === 0 || !output.includes(needle))
				throw new Error(`${name} should fail matching "${needle}":\n${output}`)
			console.log(`ok ${name} rejected`)
		}
	} finally {
		for (const [rel, content] of Object.entries(saved)) write(rel, content)
		rmSync(join(root, 'press/demos/shared-demo.sculpt.ts'), { force: true })
		rmSync(join(root, 'press/public/demos/test/shared-demo.js'), { force: true })
		rmSync(join(root, 'openspec/specs/demo2'), { recursive: true, force: true })
		rmSync(join(root, 'openspec/specs/unrelated'), { recursive: true, force: true })
		rmSync(join(root, 'press/docs/other.md'), { force: true })
		rmSync(join(root, 'press/zh-Hans/docs/other.md'), { force: true })
	}

	const finalRun = runCheck()
	if (finalRun.status !== 0)
		throw new Error(
			`fixture did not recover after mutations:\n${finalRun.stdout}\n${finalRun.stderr}`
		)
	console.log('test:check-docs: all cases passed')
} finally {
	rmSync(root, { recursive: true, force: true })
}
