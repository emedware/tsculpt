// Runs the three packaged-release suites (skills, init/create and packaged
// CLI) against one freshly packed tarball. Each `npm pack` invokes prepack
// (three wasm-pack builds + build:lib); packing once here instead of three
// times removes two redundant rebuilds from the CI tier.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'tsculpt-packaged-'))
try {
	console.log('[packaged] packing release tarball once')
	const archive = execFileSync('npm', ['pack', '--silent', '--pack-destination', dir], {
		cwd: root,
		encoding: 'utf8',
	}).trim()
	const tarball = join(dir, archive)
	for (const script of ['test-skills.mjs', 'test-init.mjs', 'test-cli-packaged.mjs']) {
		console.log(`\n[packaged] ${script}`)
		execFileSync(process.execPath, [join(root, 'scripts', script)], {
			cwd: root,
			stdio: 'inherit',
			env: { ...process.env, TSCULPT_TEST_TARBALL: tarball },
		})
	}
} finally {
	rmSync(dir, { recursive: true, force: true })
}
