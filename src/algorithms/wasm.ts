/**
 * Node-side helpers for the wasm-pack output shipped under
 * `public/ts-*-wasm`.
 *
 * Those directories are plain package assets, not npm packages: they are
 * imported through package-relative specifiers
 * (`../../public/ts-*-wasm/ts_*.js`), which resolve to the same file from
 * `src/algorithms` (Vitest), `dist/algorithms` (Vite dev / ESM) and the
 * bundled CLI at `dist/cli/index.bundle.cjs` — all two levels below the
 * package root.
 */

/**
 * Read a wasm binary (path relative to the wasm-assisted module) as an
 * ArrayBuffer. `wasm-pack`'s web glue resolves its `.wasm` through
 * `import.meta.url` + `fetch()`, which is unavailable/empty under Node
 * (especially inside the CJS CLI bundle), so Node passes the bytes directly.
 */
export async function readWasmBytes(relativePath: string): Promise<ArrayBuffer> {
	const { readFileSync } = await import('node:fs')
	const { fileURLToPath, pathToFileURL } = await import('node:url')
	// The bundled CJS CLI provides __filename; ESM output and Vitest provide
	// import.meta.url.
	const base =
		typeof __filename !== 'undefined' ? pathToFileURL(__filename) : new URL(import.meta.url)
	const bytes = readFileSync(fileURLToPath(new URL(relativePath, base)))
	return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}
