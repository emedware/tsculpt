import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'

const __dirname = dirname(fileURLToPath(import.meta.url))

// Create dist directory if it doesn't exist
const distDir = join(__dirname, 'dist')
if (!existsSync(distDir)) {
	mkdirSync(distDir, { recursive: true })
}

// Build CLI with esbuild
console.log('Building CLI with esbuild...')

try {
	console.log('Building package entry...')
	// Split out the shared implementation so both public entries use the same
	// classes and backend registry while retaining their own exports.
	buildSync({
		absWorkingDir: __dirname,
		entryPoints: { index: 'src/index.ts', 'core/index.bundle': 'src/core/index.ts' },
		outdir: distDir,
		bundle: true,
		splitting: true,
		platform: 'neutral',
		target: 'es2022',
		format: 'esm',
		packages: 'external',
	})

	// Build CJS bundle for better compatibility with commander.js
	buildSync({
		absWorkingDir: __dirname,
		entryPoints: ['src/cli/index.ts'],
		bundle: true,
		platform: 'node',
		target: 'node22',
		format: 'cjs',
		outfile: 'dist/cli/index.bundle.cjs',
		// CommonJS exposes the bundle path through __filename.
		define: { 'import.meta.url': 'tsculptBundleUrl' },
		banner: { js: "const tsculptBundleUrl = require('node:url').pathToFileURL(__filename).href;" },
		external: [
			'@jscad/*',
			'typescript',
			'vite',
			'@vitejs/plugin-vue',
			'unplugin-vue-components',
			'@primevue/auto-import-resolver',
			'three',
			'primevue',
			'vue',
			'vue-router',
			'clipper2-wasm',
			// earcut is intentionally bundled (not external): it is ESM-only,
			// and esbuild's Node-mode CJS interop for an external `require` of
			// an ESM package sets `.default` to the whole module namespace
			// instead of the default-exported function, breaking planar
			// repair in the packaged CLI (fix-packaged-cli-mesh-repair).
			'flat-diamond',
			'ts-morph',
		],
	})

	// Copy the Vite dev-server app sources that are not emitted by tsc, especially Vue SFCs.
	cpSync(join(__dirname, 'src', 'client'), join(distDir, 'client'), {
		recursive: true,
		filter: (source) => !source.endsWith('.test.ts'),
	})
	cpSync(join(__dirname, 'src', 'worker'), join(distDir, 'worker'), { recursive: true })

	const indexHtml = readFileSync(join(__dirname, 'index.html'), 'utf-8').replace(
		'/src/client/main.ts',
		'/client/main.ts'
	)
	writeFileSync(join(distDir, 'index.html'), indexHtml)

	console.log('✓ CLI built successfully')
} catch (error) {
	console.error('✗ CLI build failed:', error)
	process.exit(1)
}
