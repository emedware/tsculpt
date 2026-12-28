import { spawnSync } from 'node:child_process'
import {
	type Dirent,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { isSculptFileName } from '../sculptFile'
import { findTsculptPackage } from './package'
import { installBundledSkills } from './skills'

export const DEFAULT_CONFIG_FILE = 'tsculpt.config.json'
export const DEFAULT_TSCONFIG_FILE = 'tsconfig.json'
export const DEFAULT_SKILLS_DIR = '.agents/skills'
export const DEFAULT_SCULPT_DIR = 'src'
export const STARTER_SCULPT_FILE = `${DEFAULT_SCULPT_DIR}/model.sculpt.ts`
export const DEFAULT_DEV_SCRIPT = 'tsculpt dev'

export const DEFAULT_CONFIG_CONTENT = `${JSON.stringify(
	{ sculptDir: DEFAULT_SCULPT_DIR, port: '5573', host: 'localhost', defaultFormat: 'stl' },
	null,
	'\t'
)}\n`

export const DEFAULT_TSCONFIG_CONTENT = `${JSON.stringify(
	{
		compilerOptions: {
			target: 'ES2022',
			module: 'ESNext',
			moduleResolution: 'bundler',
			lib: ['ES2022', 'DOM'],
			strict: true,
			skipLibCheck: true,
			isolatedModules: true,
			allowSyntheticDefaultImports: true,
			esModuleInterop: true,
			types: [],
		},
		include: ['src/**/*.ts', '*.d.ts'],
	},
	null,
	'\t'
)}\n`

export const STARTER_SCULPT_CONTENT = `import { box } from 'tsculpt'\n\nexport default () => box({ radius: 5 })\n`

export type InitStatus = 'created' | 'updated' | 'installed' | 'skipped' | 'already-installed'

export interface InitAction {
	item: string
	status: InitStatus
	detail?: string
}

export interface InitResult {
	/** Absolute project directory that was initialized. */
	root: string
	actions: InitAction[]
	nextSteps: string[]
}

export interface InitOptions {
	/** Project directory to initialize (default: `process.cwd()`). */
	cwd?: string
	/** Do not spawn `npm install`. */
	skipInstall?: boolean
	/** Install bundled agent skills (default: true). */
	skills?: boolean
	/** Skills directory, relative to the project root (default: `.agents/skills`). */
	skillsDir?: string
	/** Overwrite existing bundled skill directories. */
	force?: boolean
	/** Override the tsculpt dependency specifier written to package.json. */
	dependency?: string
	/** Injectable npm installer (tests). Defaults to spawning `npm install`. */
	runInstall?: (cwd: string) => void | Promise<void>
}

const DEPENDENCY_FIELDS = [
	'dependencies',
	'devDependencies',
	'peerDependencies',
	'optionalDependencies',
] as const

const GITIGNORE_ENTRIES = ['node_modules/', 'output/'] as const

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function errorDetail(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}

function readPackageJsonFile(file: string): { pkg: Record<string, unknown>; raw: string } {
	const raw = readFileSync(file, 'utf-8')
	let parsed: unknown
	try {
		parsed = JSON.parse(raw) as unknown
	} catch (error) {
		throw new Error(`Failed to parse ${file}: ${errorDetail(error)}`)
	}
	if (!isPlainObject(parsed)) {
		throw new Error(`Failed to parse ${file}: expected a JSON object`)
	}
	return { pkg: parsed, raw }
}

/** Keep the file's existing indentation style when rewriting package.json. */
function detectIndent(raw: string): string {
	const match = raw.match(/^[ \t]+(?=")/m)
	return match ? match[0] : '\t'
}

function hasDependency(pkg: Record<string, unknown>, name: string): boolean {
	return DEPENDENCY_FIELDS.some((field) => {
		const section = pkg[field]
		return isPlainObject(section) && typeof section[name] === 'string'
	})
}

function ensureFile(root: string, relativePath: string, content: string): InitAction {
	const target = join(root, relativePath)
	if (existsSync(target)) return { item: relativePath, status: 'skipped', detail: 'already exists' }
	mkdirSync(dirname(target), { recursive: true })
	writeFileSync(target, content)
	return { item: relativePath, status: 'created' }
}

const SCULPT_SCAN_IGNORE = new Set(['node_modules', '.git', 'dist', 'output'])

function hasSculptFile(root: string): boolean {
	const walk = (dir: string): boolean => {
		let entries: Dirent[]
		try {
			entries = readdirSync(dir, { withFileTypes: true })
		} catch {
			return false
		}
		for (const entry of entries) {
			if (entry.isDirectory()) {
				if (SCULPT_SCAN_IGNORE.has(entry.name)) continue
				if (walk(join(dir, entry.name))) return true
			} else if (entry.isFile() && isSculptFileName(entry.name)) {
				return true
			}
		}
		return false
	}
	return walk(root)
}

function ensureGitignore(root: string): InitAction {
	const file = join(root, '.gitignore')
	if (!existsSync(file)) {
		writeFileSync(file, `${GITIGNORE_ENTRIES.join('\n')}\n`)
		return { item: '.gitignore', status: 'created' }
	}
	const existing = readFileSync(file, 'utf-8')
	const present = new Set(existing.split(/\r?\n/).map((line) => line.trim().replace(/\/$/, '')))
	const missing = GITIGNORE_ENTRIES.filter((entry) => !present.has(entry.replace(/\/$/, '')))
	if (!missing.length) return { item: '.gitignore', status: 'skipped', detail: 'entries present' }
	const separator = existing.length > 0 && !existing.endsWith('\n') ? '\n' : ''
	writeFileSync(file, `${existing}${separator}${missing.join('\n')}\n`)
	return { item: '.gitignore', status: 'updated', detail: `added ${missing.join(', ')}` }
}

function runNpm(cwd: string, args: string[]): void {
	const command = `npm ${args.join(' ')}`
	const result = spawnSync('npm', args, {
		cwd,
		stdio: 'inherit',
		shell: process.platform === 'win32',
	})
	if (result.error) throw new Error(`Failed to run ${command}: ${result.error.message}`)
	if (result.status !== 0) {
		throw new Error(`${command} failed in ${cwd} (exit code ${result.status ?? 'unknown'})`)
	}
}

export async function initProject(options: InitOptions = {}): Promise<InitResult> {
	const root = resolve(options.cwd ?? process.cwd())
	const pkgPath = join(root, 'package.json')
	const actions: InitAction[] = []
	if (!existsSync(pkgPath)) {
		runNpm(root, ['init', '-y'])
		actions.push({ item: 'package.json', status: 'created', detail: 'npm init -y' })
	}
	const { pkg, raw } = readPackageJsonFile(pkgPath)

	// 1. package.json: tsculpt dependency + dev script (never clobber existing entries).
	const selfPackage = pkg.name === 'tsculpt'
	let dependencyAdded = false
	let packageChanged = false

	if (selfPackage) {
		actions.push({
			item: 'tsculpt dependency',
			status: 'skipped',
			detail: 'running inside the tsculpt package',
		})
	} else if (hasDependency(pkg, 'tsculpt')) {
		actions.push({
			item: 'tsculpt dependency',
			status: 'skipped',
			detail: 'already listed in package.json',
		})
	} else {
		if (pkg.dependencies === undefined) pkg.dependencies = {}
		if (!isPlainObject(pkg.dependencies)) {
			throw new Error(`${pkgPath}: "dependencies" must be an object`)
		}
		const version = findTsculptPackage().version
		const specifier = options.dependency ?? (version ? `^${version}` : 'latest')
		pkg.dependencies.tsculpt = specifier
		dependencyAdded = true
		packageChanged = true
		actions.push({
			item: 'tsculpt dependency',
			status: 'updated',
			detail: `added ${specifier}`,
		})
	}

	if (pkg.scripts !== undefined && !isPlainObject(pkg.scripts)) {
		throw new Error(`${pkgPath}: "scripts" must be an object`)
	}
	if (isPlainObject(pkg.scripts) && pkg.scripts.dev !== undefined) {
		actions.push({
			item: 'dev script',
			status: 'skipped',
			detail: 'existing "dev" script kept',
		})
	} else {
		if (pkg.scripts === undefined) pkg.scripts = {}
		const packageScripts = pkg.scripts as Record<string, unknown>
		packageScripts.dev = DEFAULT_DEV_SCRIPT
		packageChanged = true
		actions.push({
			item: 'dev script',
			status: 'updated',
			detail: `"dev": "${DEFAULT_DEV_SCRIPT}"`,
		})
	}

	if (packageChanged) {
		writeFileSync(pkgPath, `${JSON.stringify(pkg, null, detectIndent(raw))}\n`)
	}

	// 2. Default project files (existing files are never overwritten).
	actions.push(ensureFile(root, DEFAULT_CONFIG_FILE, DEFAULT_CONFIG_CONTENT))
	if (hasSculptFile(root)) {
		actions.push({
			item: STARTER_SCULPT_FILE,
			status: 'skipped',
			detail: 'sculpt files already exist',
		})
	} else {
		actions.push(ensureFile(root, STARTER_SCULPT_FILE, STARTER_SCULPT_CONTENT))
	}
	actions.push(ensureFile(root, DEFAULT_TSCONFIG_FILE, DEFAULT_TSCONFIG_CONTENT))
	actions.push(ensureGitignore(root))

	// 3. Bundled agent skills.
	if (options.skills === false) {
		actions.push({ item: 'skills', status: 'skipped', detail: 'disabled' })
	} else {
		const skillsDir = options.skillsDir ?? DEFAULT_SKILLS_DIR
		let installed: ReturnType<typeof installBundledSkills>
		try {
			installed = installBundledSkills({ cwd: root, dir: skillsDir, force: options.force })
		} catch (error) {
			throw new Error(`Failed to install bundled skills: ${errorDetail(error)}`)
		}
		const copies = installed.filter((skill) => skill.status !== 'skipped').length
		const skipped = installed.length - copies
		if (copies === 0) {
			actions.push({
				item: `skills (${skillsDir})`,
				status: 'skipped',
				detail: `${skipped} already installed (use --force to update)`,
			})
		} else {
			actions.push({
				item: `skills (${skillsDir})`,
				status: 'installed',
				detail: `${copies} installed${skipped ? `, ${skipped} skipped` : ''}`,
			})
		}
	}

	// 4. Make sure tsculpt is installed in node_modules.
	const nextSteps: string[] = []
	if (!selfPackage) {
		const isInstalled = existsSync(join(root, 'node_modules', 'tsculpt', 'package.json'))
		const needsInstall = dependencyAdded || !isInstalled
		if (!needsInstall) {
			actions.push({ item: 'node_modules/tsculpt', status: 'already-installed' })
		} else if (options.skipInstall) {
			actions.push({ item: 'npm install', status: 'skipped', detail: '--no-install' })
			nextSteps.push('npm install')
		} else {
			await (options.runInstall ?? ((cwd) => runNpm(cwd, ['install'])))(root)
			actions.push({ item: 'npm install', status: 'installed' })
		}
	}

	nextSteps.push(
		isPlainObject(pkg.scripts) && pkg.scripts.dev === DEFAULT_DEV_SCRIPT
			? 'npm run dev'
			: 'npx tsculpt dev'
	)
	return { root, actions, nextSteps }
}

export interface CreateOptions extends Omit<InitOptions, 'cwd'> {
	/** Parent directory to create the project in (default: `process.cwd()`). */
	cwd?: string
}

export interface CreateResult extends InitResult {
	/** Absolute path of the created project directory. */
	directory: string
}

/** Derive a valid npm package name from a directory path. */
export function packageNameForDirectory(directory: string): string {
	const base = basename(resolve(directory))
	const sanitized = base
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/g, '-')
		.replace(/^[._-]+/, '')
		.replace(/[._-]+$/, '')
	return sanitized || 'tsculpt-project'
}

export async function createProject(
	directory: string,
	options: CreateOptions = {}
): Promise<CreateResult> {
	const base = resolve(options.cwd ?? process.cwd())
	const target = resolve(base, directory)
	if (existsSync(target)) {
		if (!statSync(target).isDirectory()) {
			throw new Error(`Cannot create ${target}: path exists and is not a directory`)
		}
		if (readdirSync(target).length > 0) {
			throw new Error(`Cannot create ${target}: directory is not empty`)
		}
	} else {
		mkdirSync(target, { recursive: true })
	}

	const pkgPath = join(target, 'package.json')
	if (!existsSync(pkgPath)) {
		const pkg = {
			name: packageNameForDirectory(target),
			version: '0.1.0',
			private: true,
			type: 'module',
		}
		writeFileSync(pkgPath, `${JSON.stringify(pkg, null, '\t')}\n`)
	}

	const result = await initProject({ ...options, cwd: target })
	return { ...result, directory: target }
}
