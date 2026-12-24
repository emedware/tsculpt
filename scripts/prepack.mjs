import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const run = (script) => execFileSync('npm', ['run', script], { cwd: root, stdio: ['ignore', 2, 2] })

// Build from the release sources so a stale local binary cannot enter the tarball.
for (const script of ['build:wasm', 'build:wasm:math', 'build:wasm:csg']) run(script)
for (const asset of [
	'clipper2z.wasm',
	'ts-extrude-wasm/ts_extrude_bg.wasm',
	'ts-math-wasm/ts_math_bg.wasm',
	'ts-csg-wasm/ts_csg_bg.wasm',
]) {
	const bytes = readFileSync(new URL('../public/' + asset, import.meta.url))
	if (!WebAssembly.validate(bytes)) throw new Error('Invalid WASM asset: ' + asset)
}
run('build:lib')
