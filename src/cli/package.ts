import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// The bundled CJS CLI provides `__dirname`; the tsc ESM output does not.
const moduleDir =
	typeof __dirname !== 'undefined' ? __dirname : dirname(fileURLToPath(import.meta.url))

export interface TsculptPackageInfo {
	/** Directory containing the running tsculpt package.json (and bundled skills). */
	root: string
	/** Version from that package.json, when readable. */
	version?: string
}

function readPackageJson(dir: string): { name?: unknown; version?: unknown } | undefined {
	const file = join(dir, 'package.json')
	if (!existsSync(file)) return undefined
	try {
		const parsed: unknown = JSON.parse(readFileSync(file, 'utf-8'))
		return typeof parsed === 'object' && parsed !== null
			? (parsed as { name?: unknown; version?: unknown })
			: undefined
	} catch {
		return undefined
	}
}

/**
 * Locate the tsculpt package that owns the running CLI.
 *
 * Works from the bundled CJS entry (`<pkg>/dist/cli/index.bundle.cjs`), from
 * the TypeScript sources (`<repo>/src/cli/*`), and when the package is
 * installed in a consumer's `node_modules/tsculpt`. Walking up until a
 * package.json named `tsculpt` is found avoids assuming a fixed directory
 * depth, which differs between source and bundle layouts.
 */
export function findTsculptPackage(): TsculptPackageInfo {
	let current = resolve(moduleDir)
	for (let depth = 0; depth < 8; depth++) {
		const pkg = readPackageJson(current)
		if (pkg?.name === 'tsculpt') {
			return {
				root: current,
				version: typeof pkg.version === 'string' ? pkg.version : undefined,
			}
		}
		const parent = dirname(current)
		if (parent === current) break
		current = parent
	}
	// Fallback for an unexpected layout: bundle at <pkg>/dist/cli, sources at
	// <repo>/src/cli.
	return { root: resolve(moduleDir, '../..') }
}

/** Directory containing the bundled agent skills shipped with tsculpt. */
export function bundledSkillsDir(): string {
	return resolve(findTsculptPackage().root, 'skills')
}
