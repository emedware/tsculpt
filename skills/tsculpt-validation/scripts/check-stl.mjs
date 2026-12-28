import { readFileSync } from 'node:fs'

const [, , file, ...args] = process.argv
const expected = args.map(Number)
if (!file || ![0, 3].includes(args.length) || expected.some((n) => !Number.isFinite(n) || n <= 0)) {
	throw new Error('Usage: node check-stl.mjs file.stl [width depth height]')
}
const data = readFileSync(file)
const triangles = data.readUInt32LE(80)
if (!triangles || data.length !== 84 + 50 * triangles)
	throw new Error('Expected nonempty binary STL')

const edges = new Map()
const min = [Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY]
const max = [Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NEGATIVE_INFINITY]
let volume = 0
let degenerate = 0
function vertex(offset) {
	return min.map((_, i) => {
		const value = data.readFloatLE(offset + i * 4)
		if (!Number.isFinite(value)) throw new Error('Invalid coordinate')
		min[i] = Math.min(min[i], value)
		max[i] = Math.max(max[i], value)
		return value
	})
}
for (let offset = 96; offset < data.length; offset += 50) {
	const a = vertex(offset)
	const b = vertex(offset + 12)
	const c = vertex(offset + 24)
	const u = b.map((x, i) => x - a[i])
	const v = c.map((x, i) => x - a[i])
	const normal = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
	if (normal.every((x) => x === 0)) degenerate++
	volume += normal.reduce((sum, x, i) => sum + x * a[i], 0) / 6
	const points = [a, b, c].map(String)
	for (const [i, p] of points.entries()) {
		const q = points[(i + 1) % 3]
		const key = p < q ? `${p}|${q}` : `${q}|${p}`
		const edge = edges.get(key) ?? { count: 0, balance: 0 }
		edge.count++
		edge.balance += p < q ? 1 : -1
		edges.set(key, edge)
	}
}
let badEdges = 0
for (const edge of edges.values()) if (edge.count !== 2 || edge.balance !== 0) badEdges++
const size = max.map((x, i) => x - min[i])
console.log(JSON.stringify({ triangles, min, max, size, volume, degenerate, badEdges }))
if (expected.some((x, i) => Math.abs(size[i] - x) > Math.max(0.001, x * 1e-5))) {
	console.error('Unexpected dimensions, expected', expected)
	process.exitCode = 1
}
if (badEdges || degenerate || volume <= 0) process.exitCode = 1
