import { copyFileSync, cpSync, existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { bundledSkillsDir } from './package'

export interface InstallSkillsOptions {
	/** Base directory that relative skill directories resolve against (default: `process.cwd()`). */
	cwd?: string
	/** Target skills directory (default: `.agents/skills`). */
	dir?: string
	/** Overwrite existing bundled skill directories. */
	force?: boolean
}

export interface InstalledSkill {
	name: string
	target: string
	status: 'installed' | 'updated' | 'skipped'
}

/** Names of the bundled `tsculpt-*` skill directories (those containing a SKILL.md). */
export function bundledSkillNames(source: string = bundledSkillsDir()): string[] {
	if (!existsSync(source)) return []
	return readdirSync(source).filter(
		(name) => name.startsWith('tsculpt-') && existsSync(join(source, name, 'SKILL.md'))
	)
}

/**
 * Copy the bundled skills into a project. Existing skill directories are left
 * untouched unless `force` is set. Returns one entry per bundled skill so
 * callers can report what happened (and stay silent in tests).
 */
export function installBundledSkills(options: InstallSkillsOptions = {}): InstalledSkill[] {
	const source = bundledSkillsDir()
	const reference = resolve(source, '../dist/api-reference.md')
	const names = bundledSkillNames(source)
	if (!names.length) throw new Error(`No bundled tsculpt skills found at ${source}`)

	const base = resolve(options.cwd ?? process.cwd())
	const dir = resolve(base, options.dir ?? '.agents/skills')
	const results: InstalledSkill[] = []
	for (const name of names) {
		const target = join(dir, name)
		const existed = existsSync(target)
		if (existed && !options.force) {
			results.push({ name, target, status: 'skipped' })
			continue
		}
		cpSync(join(source, name), target, { recursive: true })
		if (name === 'tsculpt-modeling' && existsSync(reference)) {
			copyFileSync(reference, join(target, 'api-reference.md'))
		}
		results.push({ name, target, status: existed ? 'updated' : 'installed' })
	}
	return results
}
