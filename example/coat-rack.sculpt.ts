/**
 * ## Coat rack
 *
 * The rack is a mating-fit showcase composed from public modeling operations
 * (contours/lofts, boxes, cylinders, tubes, computed frames, unions). Every
 * socket and hook bore resolves through the active shared printing selection
 * and fixture-backed calibration records; the resolved profiles and members
 * size the geometry directly. `hub` is the single printable hub part, the
 * default export is the mounted rack preview assembled from shared member
 * definitions, and `multipart` lays out its printable pieces for 3MF output.
 * The direct reference source remains benchmark-only material.
 */
import {
	type AMesh,
	type Computed,
	ContourBase,
	type Decimal,
	type FrameOptions,
	box,
	combine,
	cylinder,
	frame,
	resolveComputable,
	tube,
	union,
	v2,
	v3,
} from 'tsculpt'
import { manufacturingParameters, matingPair, matingProfiles } from 'tsculpt/manufacturing'

export { calibrationRecords } from './integration-calibrations.mjs'
export const libraryParameters = manufacturingParameters()

const BOTTOM_WALL = 8
const ROD_EXPOSURE = 80

function circleProfile(diameter: number, segments = 32, cx = 0, cy = 0) {
	return ContourBase.from(
		Array.from({ length: segments }, (_, i) => {
			const a = (2 * Math.PI * i) / segments
			return v2(cx + (diameter / 2) * Math.cos(a), cy + (diameter / 2) * Math.sin(a))
		})
	)
}

interface RackMating {
	rodRadius: number
	boreRadius: number
	maleProfile: ContourBase
	femaleProfile: ContourBase
}

/** One shared context -> calibration -> mating resolution for every export. */
function rackMating(p: { rodDiameter: number; depth: number }): RackMating {
	const resolved = matingProfiles(circleProfile(p.rodDiameter, 64), {
		length: p.depth,
		seatingDepth: p.depth,
		wall: 3,
	})
	const boreRadius = resolved.dimensions.female.diameterMm / 2
	if (!(boreRadius > 0))
		throw new Error(`Rod diameter ${p.rodDiameter} leaves no bore after the resolved fit`)
	return {
		rodRadius: resolved.dimensions.male.diameterMm / 2,
		boreRadius,
		maleProfile: resolved.maleProfile as ContourBase,
		femaleProfile: resolved.femaleProfile as ContourBase,
	}
}

function socketSplay(mating: RackMating, footDegrees: number) {
	return Math.max(28 * (footDegrees / 32), mating.boreRadius * 2 + 1.5)
}

function socketCentres(mating: RackMating, footDegrees: number) {
	const splay = socketSplay(mating, footDegrees)
	return [
		{ id: 'centre-socket', x: 0 },
		{ id: 'left-socket', x: -splay },
		{ id: 'right-socket', x: splay },
	]
}

function buildHub(
	mating: RackMating,
	p: { depth: number; footDegrees: number },
	showRods: boolean
): Computed<AMesh> {
	const height = p.depth + BOTTOM_WALL
	const centres = socketCentres(mating, p.footDegrees)
	const body = box({
		radius: v3(50, 24, height / 2),
		center: v3(0, 0, height / 2),
	})
	let hub: Computed<AMesh> = body.holes(
		centres.map((socket) => ({
			origin: v3(socket.x, 0, height),
			z: v3(0, 0, -1),
			diameter: mating.boreRadius * 2,
			depth: p.depth,
			segments: 64,
		}))
	)
	if (showRods) {
		const rod = cylinder({
			radius: mating.rodRadius,
			height: p.depth + ROD_EXPOSURE,
			segments: 64,
			center: v3(0, 0, (p.depth + ROD_EXPOSURE) / 2),
		})
		const rods = centres.map((socket) =>
			frame({
				origin: v3(socket.x, 0, BOTTOM_WALL),
				z: v3(0, 0, 1),
				xHint: v3(1, 0, 0),
			}).place(rod)
		)
		hub = union(hub, ...rods)
	}
	return hub
}

/**
 * ## Hanger hub
 *
 * A wall hub with three blind rod sockets cut by public hole features. **Rod
 * diameter** (10–30 mm), **Socket depth** (20–30 mm) and **Foot angle from
 * vertical** (socket splay) size every interface. The shared printing
 * selection supplies the calibrated **Fit** or an explicit allowance.
 */
export function hub({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
	/** Socket depth */ socketDepth: depth = 25 as Decimal<20, 30>,
	/** Foot angle from vertical */ footAngle: footDegrees = 32 as Decimal<25, 35>,
	/** Show rods */ showRods = false as boolean,
}: Record<string, any> = {}): Computed<AMesh> {
	const mating = rackMating({ rodDiameter, depth })
	return buildHub(mating, { depth, footDegrees }, showRods)
}
export const hangerHub = hub

function footGeometry(p: {
	rodDiameter: number
	footDegrees: number
	depth: number
}): Computed<AMesh> {
	// One resolved pair supplies both the bore radius and the socket member.
	const pair = matingPair(circleProfile(p.rodDiameter, 32), {
		length: p.depth,
		seatingDepth: p.depth,
		wall: 3,
	})
	const boreRadius = pair.dimensions.female.diameterMm / 2
	if (!(boreRadius > 0))
		throw new Error(`Rod diameter ${p.rodDiameter} leaves no bore after the resolved fit`)
	const neckOuter = boreRadius + 6
	if (neckOuter >= 25)
		throw new Error(
			`Rod diameter ${p.rodDiameter} leaves no wall around the foot socket neck (pad radius 25 mm)`
		)
	const tilt = (p.footDegrees * Math.PI) / 180
	const axis = v3(Math.sin(tilt), 0, Math.cos(tilt))
	// The pad height keeps the tilted socket block above the print bed.
	const padHeight = Math.max(5, (boreRadius + 3) * Math.abs(Math.sin(tilt)))
	const pad = cylinder({
		radius: 25,
		height: padHeight,
		segments: 32,
		center: v3(0, 0, padHeight / 2),
	})
	// The public mating socket block already carries the resolved blind bore;
	// its bottom opens onto the pad top so the union gives a socketed foot.
	const placedSocket = frame({
		origin: v3(0, 0, padHeight),
		z: axis,
		xHint: v3(Math.cos(tilt), 0, -Math.sin(tilt)),
	}).place(pair.socket)
	return combine(pad, placedSocket)
}

/**
 * Print three copies. The flat pad lies on Z=0 and the socket points toward the hub.
 * Match the angle control to the hub when changing the leg splay.
 */
export function foot({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
	/** Foot angle from vertical */ footAngle: footDegrees = 32 as Decimal<25, 35>,
	/** Socket depth */ socketDepth: depth = 25 as Decimal<20, 30>,
}: Record<string, any> = {}): Computed<AMesh> {
	return footGeometry({ rodDiameter, footDegrees, depth })
}

/**
 * Hook fittings for the rack, composed as a public tube collar plus reach arms.
 */
export function centerHooks({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
	/** Hook reach */ hookReach: reach = 65 as Decimal<45, 90>,
	/** Socket depth */ socketDepth: depth = 25 as Decimal<20, 30>,
}: Record<string, any> = {}): Computed<AMesh> {
	const mating = rackMating({ rodDiameter, depth })
	return hookFitting(3, reach, 0, depth, mating)
}

/** Closed collar. Slide it over a rod end before assembly. No taper or clamp. */
export function sideHooks({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
	/** Hook reach */ hookReach: reach = 65 as Decimal<45, 90>,
	/** Rod angle from vertical */ rodAngle: degrees = 12.32842132 as Decimal<0, 20>,
}: Record<string, any> = {}): Computed<AMesh> {
	const mating = rackMating({
		rodDiameter,
		depth: 32,
	})
	return hookFitting(2, reach, (degrees * Math.PI) / 180, undefined, mating)
}

function hookFitting(
	count: number,
	reach: number,
	tilt: number,
	depth: number | undefined,
	mating: RackMating
): Computed<AMesh> {
	const outerRadius = mating.boreRadius + 6
	if (!(reach > outerRadius))
		throw new Error(`Hook reach ${reach} leaves no arm beyond collar radius ${outerRadius}`)
	const height = depth ?? 32
	const collar = tube({
		inner: mating.boreRadius,
		outer: outerRadius,
		height,
		segments: 32,
	})
	const armLength = reach - outerRadius
	const arm = box({
		radius: v3(armLength / 2, 4, 6),
		center: v3(outerRadius + armLength / 2, 0, 0),
	})
	const angles =
		count === 2 ? [-Math.PI / 3, Math.PI / 3] : [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3]
	const arms = angles.map((a) =>
		frame({
			origin: v3(0, 0, 0),
			z: v3(0, 0, 1),
			xHint: v3(Math.cos(a), Math.sin(a), 0),
		}).place(arm)
	)
	let mesh: Computed<AMesh> = combine(collar, ...arms)
	if (tilt !== 0) {
		mesh = frame({
			origin: v3(0, 0, 0),
			z: v3(Math.sin(tilt), 0, Math.cos(tilt)),
			xHint: v3(Math.cos(tilt), 0, -Math.sin(tilt)),
		}).place(mesh)
	}
	return mesh
}

interface RackParams {
	rodDiameter: number
	depth: number
	footDegrees: number
	reach: number
	rodAngleDegrees: number
}

interface RackMember {
	id: string
	name: string
	partId: string
	role: 'printable' | 'reference'
	geometry: Computed<AMesh>
	assemblyTransform: FrameOptions
	printTransform: FrameOptions
}

function rackMembers(p: RackParams): RackMember[] {
	const mating = rackMating({ rodDiameter: p.rodDiameter, depth: p.depth })
	const centres = socketCentres(mating, p.footDegrees)
	const height = p.depth + BOTTOM_WALL
	const standTop = ROD_EXPOSURE + height
	const hubFrame: FrameOptions = {
		origin: v3(0, 0, standTop),
		z: v3(0, 0, -1),
		xHint: v3(1, 0, 0),
	}
	const rodLength = p.depth + ROD_EXPOSURE
	const rodPart = cylinder({
		radius: mating.rodRadius,
		height: rodLength,
		segments: 64,
		center: v3(0, 0, rodLength / 2),
	})
	const hubGeometry = buildHub(mating, { depth: p.depth, footDegrees: p.footDegrees }, false)
	const footPart = footGeometry({
		rodDiameter: p.rodDiameter,
		footDegrees: p.footDegrees,
		depth: p.depth,
	})
	const centrePart = hookFitting(3, p.reach, 0, p.depth, mating)
	const sidePart = hookFitting(
		2,
		p.reach,
		(p.rodAngleDegrees * Math.PI) / 180,
		undefined,
		rackMating({ rodDiameter: p.rodDiameter, depth: 32 })
	)
	const members: RackMember[] = [
		{
			id: 'hub',
			name: 'Rack hub',
			partId: 'hub',
			role: 'printable',
			geometry: hubGeometry,
			assemblyTransform: hubFrame,
			printTransform: {},
		},
		...centres.map((socket, index) => ({
			id: `rod-${index + 1}`,
			name: 'Display rod',
			partId: 'rod',
			role: 'reference' as const,
			geometry: rodPart,
			assemblyTransform: {
				origin: v3(socket.x, 0, p.depth + ROD_EXPOSURE),
				z: v3(0, 0, -1),
				xHint: v3(1, 0, 0),
			},
			printTransform: { origin: v3(160, index * 30, 0) },
		})),
		{
			id: 'center-hooks',
			name: 'Center hooks',
			partId: 'centerHooks',
			role: 'printable',
			geometry: centrePart,
			assemblyTransform: { origin: v3(0, 0, p.depth + 30) },
			printTransform: { origin: v3(0, 130, 0) },
		},
		...[-1, 1].map((side, index) => ({
			id: `side-hooks-${index + 1}`,
			name: 'Side hooks',
			partId: 'sideHooks',
			role: 'printable' as const,
			geometry: sidePart,
			assemblyTransform: {
				origin: v3(side * socketSplay(mating, p.footDegrees), 0, 55),
				...(index === 1 ? { z: v3(0, 0, 1), xHint: v3(-1, 0, 0) } : {}),
			},
			printTransform: { origin: v3(index * 130, 220, 0) },
		})),
		...centres.map((socket, index) => ({
			id: `foot-${index + 1}`,
			name: 'Rack foot',
			partId: 'foot',
			role: 'printable' as const,
			geometry: footPart,
			assemblyTransform: {
				origin: v3(socket.x, 0, 0),
				...(index === 2 ? { z: v3(0, 0, 1), xHint: v3(-1, 0, 0) } : {}),
			},
			printTransform: { origin: v3(index * 70, 320, 0) },
		})),
	]
	return members
}

/**
 * Mounted rack preview: the inverted hub caps three display legs down to the
 * three feet, with the center and side hook collars seated along the rods.
 * Printable parts and their coordinates come from the same member definitions
 * as `multipart`.
 */
export default function mountedRack({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
	/** Socket depth */ socketDepth: depth = 25 as Decimal<20, 30>,
	/** Foot angle from vertical */ footAngle: footDegrees = 32 as Decimal<25, 35>,
	/** Hook reach */ hookReach: reach = 65 as Decimal<45, 90>,
	/** Rod angle from vertical */ rodAngle: rodAngleDegrees = 12.32842132 as Decimal<0, 20>,
	/** Show rods */ showRods = false as boolean,
}: Record<string, any> = {}): Computed<AMesh> {
	// The mounted rack always shows its display rods; Show rods remains the
	// upright hub-part preview control.
	void showRods
	const members = rackMembers({ rodDiameter, depth, footDegrees, reach, rodAngleDegrees })
	return combine(...members.map((member) => frame(member.assemblyTransform).place(member.geometry)))
}

export async function multipart({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
	/** Socket depth */ socketDepth: depth = 25 as Decimal<20, 30>,
	/** Foot angle from vertical */ footAngle: footDegrees = 32 as Decimal<25, 35>,
	/** Hook reach */ hookReach: reach = 65 as Decimal<45, 90>,
	/** Rod angle from vertical */ rodAngle: rodAngleDegrees = 12.32842132 as Decimal<0, 20>,
	/** Show rods */ showRods = false as boolean,
}: Record<string, any> = {}) {
	void showRods
	const members = rackMembers({
		rodDiameter,
		depth,
		footDegrees,
		reach,
		rodAngleDegrees,
	})
	const printable = new Map<string, { id: string; name: string; mesh: AMesh }>()
	const placements = []
	for (const member of members.filter((entry) => entry.role === 'printable')) {
		if (!printable.has(member.partId)) {
			printable.set(member.partId, {
				id: member.partId,
				name: member.name,
				mesh: await resolveComputable(member.geometry),
			})
		}
		placements.push({
			id: member.id,
			name: member.name,
			partId: member.partId,
			assemblyTransform: member.assemblyTransform,
			printTransform: member.printTransform,
		})
	}
	return { parts: [...printable.values()], placements }
}
