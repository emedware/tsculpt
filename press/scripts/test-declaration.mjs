// test:declaration — the shipped demo-declaration validator (demo-shared.mjs,
// delegating to src/client/lib/numeric-parameter.ts) names the problem for
// invalid numeric declarations, and check-demos prefixes it with the demo
// and parameter names.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { numericDeclarationProblem } from './demo-shared.mjs'

assert.equal(numericDeclarationProblem({ type: 'Integer', args: [4, 24], default: 12 }), null)
assert.equal(numericDeclarationProblem({ type: 'Decimal', args: [2, 20], default: 8.5 }), null)
assert.equal(numericDeclarationProblem({ type: 'String', args: [], default: 'x' }), null)
assert.match(numericDeclarationProblem({ type: 'Integer', args: [24, 4], default: 12 }), /greater/)
assert.match(
	numericDeclarationProblem({ type: 'Integer', args: [4, 24], default: 12.5 }),
	/not-integer/
)
assert.match(
	numericDeclarationProblem({ type: 'Decimal', args: [2, 20], default: 99 }),
	/not admissible/
)
assert.match(numericDeclarationProblem({ type: 'Decimal', default: 8 }), /missing/)
assert.match(
	numericDeclarationProblem({ type: 'Decimal', args: [2, Number.NaN], default: 8 }),
	/finite/
)
// End-to-end: check:demos must fail an invalid declaration naming both
// the demo and the parameter. A temporary invalid demo is written into
// press/demos, checked by name, and always removed afterwards.
{
	const pressDir = join(dirname(fileURLToPath(import.meta.url)), '..')
	const bad = join(pressDir, 'demos/zz-invalid-declaration.sculpt.ts')
	writeFileSync(
		bad,
		"import { type Decimal, box } from 'tsculpt'\nexport default function zzInvalid({ 'Bad size': size = 99 as Decimal<0, 10> } = {}) { return box({ radius: size }) }\n"
	)
	try {
		let output = ''
		try {
			execFileSync(
				process.execPath,
				['--import', 'tsx', 'scripts/check-demos.mjs', 'zz-invalid-declaration'],
				{
					cwd: pressDir,
					encoding: 'utf8',
					timeout: 120_000,
				}
			)
		} catch (error) {
			output = `${error.stdout?.toString() ?? ''}\n${error.stderr?.toString() ?? ''}`
		}
		assert.ok(output.includes('zz-invalid-declaration'), `failure must name the demo:\n${output}`)
		assert.ok(output.includes('Bad size'), `failure must name the parameter:\n${output}`)
		assert.ok(
			output.includes('invalid declaration'),
			`failure must describe the problem:\n${output}`
		)
		console.log('ok check:demos rejects invalid declaration naming demo + parameter')
	} finally {
		rmSync(bad, { force: true })
	}
}
console.log('test:declaration: all cases passed')
