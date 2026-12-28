import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync } from 'node:fs'
import { basename, join } from 'node:path'

/**
 * Packs the release tarball for a packaged-test scratch consumer.
 *
 * `npm pack` runs `prepack`, which rebuilds every WASM crate and the library
 * bundle. The three packaged suites share one tarball when run through
 * `npm run test:packaged` (via `TSCULPT_TEST_TARBALL`) instead of rebuilding
 * the release artifacts three times in a row.
 */
export function prepareTestTarball(cwd, packCwd = process.cwd()) {
	const provided = process.env.TSCULPT_TEST_TARBALL
	if (provided) {
		if (!existsSync(provided)) {
			throw new Error(`TSCULPT_TEST_TARBALL does not exist: ${provided}`)
		}
		const archive = basename(provided)
		copyFileSync(provided, join(cwd, archive))
		return archive
	}
	return execFileSync('npm', ['pack', '--silent', '--pack-destination', cwd], {
		cwd: packCwd,
		encoding: 'utf8',
	}).trim()
}
