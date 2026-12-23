import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { rewriteTsculptImports } from './compiler'

const ts = createRequire(import.meta.url)('typescript')
const SELF = '/pkg/dist/cli/index.bundle.cjs'
const TARGET = JSON.stringify(`file://${SELF}`)

describe('rewriteTsculptImports (AST-based specifier rewriting)', () => {
	it('emits valid JavaScript when the bundle path contains an apostrophe', () => {
		const out = rewriteTsculptImports(`import { box } from 'tsculpt'`, "/pkg/user's/cli.cjs", ts)
		const parsed = ts.createSourceFile('model.js', out, ts.ScriptTarget.ES2022, true)
		expect(parsed.parseDiagnostics).toEqual([])
		expect(parsed.statements[0].moduleSpecifier.text).toBe("file:///pkg/user's/cli.cjs")
	})
	it('rewrites static import specifiers to the bundle', () => {
		const out = rewriteTsculptImports(`import { box } from 'tsculpt'`, SELF, ts)
		expect(out).toBe(`import { box } from ${TARGET}`)
	})

	it('rewrites tsculpt/core specifiers', () => {
		const out = rewriteTsculptImports(`import { box } from "tsculpt/core"`, SELF, ts)
		expect(out).toBe(`import { box } from ${TARGET}`)
	})

	it('rewrites side-effect imports, export-from, and dynamic import()', () => {
		const code = [
			`import 'tsculpt'`,
			`export * from 'tsculpt'`,
			`const m = await import('tsculpt')`,
		].join('\n')
		const out = rewriteTsculptImports(code, SELF, ts)
		expect(out).toBe(
			[`import ${TARGET}`, `export * from ${TARGET}`, `const m = await import(${TARGET})`].join(
				'\n'
			)
		)
	})

	it('does not modify string literals containing import-like text', () => {
		const code = `const label = 'import "tsculpt"'\nconst tpl = \`from 'tsculpt'\``
		expect(rewriteTsculptImports(code, SELF, ts)).toBe(code)
	})

	it('does not modify comments containing import-like text', () => {
		const code = `// import "tsculpt"\n/* from 'tsculpt' */\nconst x = 1`
		expect(rewriteTsculptImports(code, SELF, ts)).toBe(code)
	})

	it('rewrites the specifier but preserves surrounding string contents verbatim', () => {
		const code = `import { box } from 'tsculpt'\nconst label = 'import "tsculpt"'`
		const out = rewriteTsculptImports(code, SELF, ts)
		expect(out).toBe(`import { box } from ${TARGET}\nconst label = 'import "tsculpt"'`)
	})

	it('leaves unrelated specifiers and computed import() arguments alone', () => {
		const code = `import fs from 'node:fs'\nconst name = 'tsculpt'\nawait import(name)\nawait import('tscul' + 'pt')`
		expect(rewriteTsculptImports(code, SELF, ts)).toBe(code)
	})

	it('ignores similar-but-different package names', () => {
		const code = `import x from 'tsculpt-foo'\nimport y from '@tsculpt/core'`
		expect(rewriteTsculptImports(code, SELF, ts)).toBe(code)
	})

	it('points a source-mode entry at the package source entry', () => {
		const out = rewriteTsculptImports(
			`import { box } from 'tsculpt'`,
			'/pkg/src/cli/compiler.ts',
			ts
		)
		expect(out).toBe('import { box } from "file:///pkg/src/index.ts"')
	})

	it('points sculpts at a non-CJS bundle at the bundle itself', () => {
		const out = rewriteTsculptImports(
			`import { box } from 'tsculpt'`,
			'/pkg/dist/cli/index.bundle.mjs',
			ts
		)
		expect(out).toBe('import { box } from "file:///pkg/dist/cli/index.bundle.mjs"')
	})
})
