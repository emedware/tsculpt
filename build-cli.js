import { execSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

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
	execSync(
		'npx esbuild src/index.ts --bundle --platform=neutral --target=es2022 --format=esm --outfile=dist/index.js --packages=external',
		{
			stdio: 'inherit',
			cwd: __dirname,
		}
	)

	// Build CJS bundle for better compatibility with commander.js
	execSync(
		'npx esbuild src/cli/index.ts --bundle --platform=node --target=node20 --format=cjs --outfile=dist/cli/index.bundle.cjs --external:@jscad/* --external:typescript --external:vite --external:@vitejs/plugin-vue --external:unplugin-vue-components --external:@primevue/auto-import-resolver --external:three --external:primevue --external:vue --external:vue-router --external:clipper2-wasm --external:earcut --external:flat-diamond --external:ts-morph',
		{
			stdio: 'inherit',
			cwd: __dirname,
		}
	)

	// Create a wrapper script with shebang (must be .cjs because package.json has "type": "module")
	const wrapperPath = join(distDir, 'cli', 'index.cjs')
	const wrapperContent = `#!/usr/bin/env node
const { program } = require('./index.bundle.cjs');
if (require.main === module) program.parse();
`
	writeFileSync(wrapperPath, wrapperContent)

	// Make the wrapper executable
	chmodSync(wrapperPath, 0o755)

	// Copy wasm modules
	console.log('Copying wasm modules...')
	const publicDir = join(__dirname, 'public')
	const wasmModules = ['ts-extrude-wasm', 'ts-math-wasm', 'ts-csg-wasm']
	for (const module of wasmModules) {
		const source = join(publicDir, module)
		const dest = join(distDir, module)
		if (existsSync(source)) {
			cpSync(source, dest, { recursive: true })
			console.log(`✓ Copied ${module}`)
		} else {
			console.warn(`! Wasm module not found at ${source}`)
		}
	}

	// Copy the Vite dev-server app sources that are not emitted by tsc, especially Vue SFCs.
	cpSync(join(__dirname, 'src', 'client'), join(distDir, 'client'), { recursive: true })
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
