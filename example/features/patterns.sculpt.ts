import { type Decimal, type Integer, box, featurePattern, frameBase, v3 } from 'tsculpt'

const SITE_IDS = ['site-1', 'site-2', 'site-3', 'site-4', 'site-5', 'site-6'] as const

/** Six points along a curved arc on the top face of the plate. */
function curvedPlatePoints(): [number, number, number][] {
	const points: [number, number, number][] = []
	for (let i = 0; i < 6; i++) {
		const x = -35 + i * 14
		const y = -14 + (x * x) / 50
		points.push([x, y, 2])
	}
	return points
}

function siteIds() {
	return [...SITE_IDS]
}

// Generic feature patterns demo (add-feature-patterns). Six hole sites follow
// a curved polyline on a plate; site three is excluded before validation and
// every remaining site is cut along its local inward-facing surface normal.
export default async function curvedPattern({
	'Hole diameter': diameter = 4 as Decimal<2, 6>,
	'Skipped site': skipped = 3 as Integer<1, 6>,
} = {}) {
	const host = box({ radius: v3(50, 30, 2) })
	const { mesh, report } = await featurePattern({
		host,
		sites: { points: curvedPlatePoints(), count: 6, xHint: v3(0, 1, 0) },
		ids: siteIds(),
		exclude: [`site-${skipped}`],
		feature: { diameter, through: true, segments: 24 },
	}).compute()
	if (!report.ok || !mesh) throw new Error(report.message)
	const frames = report.sites.filter((site) => site.frame && site.normal)
	const aligned = frames.every((site) => {
		const dot =
			site.frame!.zAxis[0] * site.normal![0] +
			site.frame!.zAxis[1] * site.normal![1] +
			site.frame!.zAxis[2] * site.normal![2]
		return Math.abs(dot + 1) < 1e-6
	})
	console.warn(
		`pattern: ${report.appliedSites.length} curve holes, site-${skipped} skipped, ` +
			`local normals ${aligned ? 'aligned' : 'misaligned'}, volume ${report.volume!.toFixed(1)}`
	)
	return mesh
}

// The same pattern repeated across coordinates on a selected face, skipping
// the third site in row-major order; every frame still points into the plate.
export async function acrossFaces({
	'Face bore diameter': diameter = 8 as Decimal<4, 12>,
	'Skipped site': skipped = 3 as Integer<1, 6>,
} = {}) {
	const host = box({ radius: v3(40, 30, 3) })
	const top = host.select('top face', {
		kind: 'face',
		predicate: (face) => face.normal[2] > 0.9,
	})
	const coordinates: [number, number][] = [
		[-20, 0],
		[-10, 17],
		[10, 17],
		[20, 0],
		[10, -17],
		[-10, -17],
	]
	const { mesh, report } = await featurePattern({
		host,
		sites: {
			face: top,
			coordinates,
			frame: frameBase({ origin: v3(0, 0, 3), z: v3(0, 0, 1), xHint: v3(1, 0, 0) }),
		},
		ids: siteIds(),
		exclude: [`site-${skipped}`],
		feature: { diameter, through: true, segments: 24 },
	}).compute()
	if (!report.ok || !mesh) throw new Error(report.message)
	console.warn(
		`pattern: ${report.appliedSites.length} face holes across ${coordinates.length} sites, ` +
			`site-${skipped} skipped, volume ${report.volume!.toFixed(1)}`
	)
	return mesh
}
