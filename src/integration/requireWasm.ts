import { existsSync } from 'node:fs'
import { join } from 'node:path'

const REQUIRED_WASM = [
	'public/ts-csg-wasm/ts_csg_bg.wasm',
	'public/ts-extrude-wasm/ts_extrude_bg.wasm',
	'public/ts-math-wasm/ts_math_bg.wasm',
	'node_modules/clipper2-wasm/dist/es/clipper2z.wasm',
] as const

export function assertRequiredWasmPresent(root = process.cwd()): string[] {
	const missing = REQUIRED_WASM.filter((rel) => !existsSync(join(root, rel)))
	if (missing.length > 0) {
		throw new Error(
			`[tsculpt integration] required WASM missing: ${missing.join(', ')}\nBuild it with \`npm run build:wasm && npm run build:wasm:math && npm run build:wasm:csg\`, then re-run \`npm run test:integration\`. The fast facade suite (\`npm test\`) does not need WASM.`
		)
	}
	return [...REQUIRED_WASM]
}

export default function setup() {
	assertRequiredWasmPresent()
}
