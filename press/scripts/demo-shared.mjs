// Shared helpers for build-demos.mjs and check-demos.mjs: parameter-metadata
// injection (the dev viewer's Vite plugin, used directly), CLI-style
// transpilation, and the esbuild alias plugin that mirrors vite.config.ts so
// a bundle always sees exactly one DI instance.
import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { numericDeclarationProblem as numericDeclarationProblemImpl } from '../../src/client/lib/numeric-parameter.ts'
import paramMetadataInjector from '../../src/vite/paramMetadata.ts'

const injector = paramMetadataInjector()

export async function withMetadata(source, id) {
	let result = injector.transform(source, id)
	if (result && typeof result.then === 'function') result = await result
	return typeof result === 'string' ? result : (result?.code ?? source)
}

/**
 * Validate declared demo parameter metadata via the single shared
 * implementation in src/client/lib/numeric-parameter.ts (also covered by
 * its unit tests): numeric kinds need a finite, ordered [min, max] range
 * and an admissible (finite, in-range, whole for Integer) default.
 * Returns a problem description, or null.
 */
export function numericDeclarationProblem(meta) {
	return numericDeclarationProblemImpl(meta?.type, meta?.args, meta?.default)
}

export function metadataOf(transformed) {
	const marker = 'export const tsculptMetadata = JSON.parse('
	const at = transformed.lastIndexOf(marker)
	if (at < 0) return {}
	const argument = transformed
		.slice(at + marker.length)
		.trim()
		.replace(/\);$/, '')
	return JSON.parse(JSON.parse(argument)).functions
}

/** Same transpile recipe as src/cli/compiler.ts. */
export function transpile(source) {
	return ts.transpileModule(source, {
		compilerOptions: {
			module: ts.ModuleKind.ESNext,
			target: ts.ScriptTarget.ES2022,
			moduleResolution: ts.ModuleResolutionKind.Bundler,
			esModuleInterop: true,
			allowSyntheticDefaultImports: true,
			skipLibCheck: true,
		},
	}).outputText
}

export function aliasPlugin(rootDir) {
	const core = join(rootDir, 'src/core')
	const resolveFile = (base) => {
		for (const candidate of [base, `${base}.ts`, `${base}.js`, join(base, 'index.ts')])
			if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
		return base
	}
	return {
		name: 'tsculpt-alias',
		setup(build) {
			build.onResolve({ filter: /^tsculpt\/manufacturing$/ }, () => ({
				path: resolveFile(join(rootDir, 'src/manufacturing.ts')),
			}))
			build.onResolve({ filter: /^tsculpt(\/core)?$/ }, () => ({
				path: resolveFile(join(core, 'index.ts')),
			}))
			build.onResolve({ filter: /^@tsculpt\// }, (args) => ({
				path: resolveFile(join(core, args.path.slice('@tsculpt/'.length))),
			}))
			build.onResolve({ filter: /^@tsculpt$/ }, () => ({
				path: resolveFile(join(core, 'index.ts')),
			}))
			build.onResolve({ filter: /^@meta$/ }, () => ({ path: join(rootDir, 'src/meta.ts') }))
			// yaml's node entry (dist/index.js, CJS) requires `process` and
			// fails under esbuild's platform:node ESM output ("Dynamic
			// require of process"). Its browser entry is pure ESM and works
			// in both the browser demo bundle and the Node check bundle.
			build.onResolve({ filter: /^yaml$/ }, () => ({
				path: join(rootDir, 'node_modules/yaml/browser/index.js'),
			}))
		},
	}
}
