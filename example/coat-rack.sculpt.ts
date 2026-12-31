/**
 * ## Coat rack
 *
 * The rack is a mating-fit showcase composed from public modeling operations
 * (contours/lofts, boxes, cylinders, tubes, frames, unions). Every socket and
 * hook bore resolves through one shared manufacturing selection; the frozen
 * direct source remains benchmark-only material.
 */
import {
	type AMesh,
	ContourBase,
	type Decimal,
	box,
	cylinder,
	frameBase,
	info,
	loftSolid,
	tube,
	union,
	v2,
	v3,
} from 'tsculpt'
import {
	type FitKind,
	type MatingReport,
	manufacturingSelectionFromValues,
	matingOptionsFromSelection,
	matingPair,
} from 'tsculpt/manufacturing'
import { integrationCalibrationRecords } from './integration-calibrations.mjs'

const FIT_KINDS = ['press', 'snug', 'sliding', 'loose'] as const

function circleProfile(diameter: number, segments = 32, cx = 0, cy = 0) {
	return ContourBase.from(
		Array.from({ length: segments }, (_, i) => {
			const a = (2 * Math.PI * i) / segments
			return v2(cx + (diameter / 2) * Math.cos(a), cy + (diameter / 2) * Math.sin(a))
		})
	)
}

function rectangleProfile(width: number, height: number) {
	return ContourBase.from([
		v2(-width / 2, -height / 2),
		v2(width / 2, -height / 2),
		v2(width / 2, height / 2),
		v2(-width / 2, height / 2),
	])
}

interface RackMating {
	rodRadius: number
	boreRadius: number
	report: MatingReport
	socketMesh: AMesh
	selection: ReturnType<typeof manufacturingSelectionFromValues>
}

/** One shared selection -> calibration -> mating resolution for every export. */
function rackMating(p: {
	rodDiameter: number
	fit: FitKind
	clearance: number
	depth: number
}): RackMating {
	const fit = (FIT_KINDS as readonly string[]).includes(p.fit) ? p.fit : 'sliding'
	const selection = manufacturingSelectionFromValues({
		Fit: fit,
		'Input allowance per side': p.clearance,
	})
	const calibrationRecords = integrationCalibrationRecords(selection)
	const options = matingOptionsFromSelection(selection, calibrationRecords)
	const profile = circleProfile(p.rodDiameter)
	const pair = matingPair(profile, {
		...options,
		length: p.depth,
		seatingDepth: p.depth,
		wall: 3,
	})
	const report = pair.report
	const boreRadius = report.nominalBoreDiameterMm / 2
	if (!(boreRadius > 0))
		throw new Error(
			`Rod diameter ${p.rodDiameter} with ${report.requestedClearancePerSideMm} mm per side leaves no bore`
		)
	info`coat-rack fit: ${selection.fit} (${report.allowanceSource}) requested ${report.requestedClearancePerSideMm.toFixed(3)} mm per side, measured ${report.measuredClearancePerSideMm.toFixed(3)} mm per side, socket Ø${report.nominalBoreDiameterMm.toFixed(3)} mm`
	return {
		rodRadius: report.nominalPinDiameterMm / 2,
		boreRadius,
		report,
		socketMesh: pair.socket as unknown as AMesh,
		selection,
	}
}

/**
 * ## Hanger hub
 *
 * A wall hub with three blind rod sockets composed by one public loft. **Rod
 * diameter** (10–30 mm), **Socket depth** (20–30 mm) and **Foot angle from
 * vertical** (socket splay) size every interface; **Fit** or an explicit
 * **Clearance per side** drives the shared mating fit.
 */
export default async function hangerHub({
	'Rod diameter': rodDiameter = 18 as Decimal<10, 30>,
	'Socket depth': depth = 25 as Decimal<20, 30>,
	'Foot angle from vertical': footDegrees = 32 as Decimal<25, 35>,
	'Show rods': showRods = false as boolean,
	'Fit': fit = 'sliding' as 'press' | 'snug' | 'sliding' | 'loose',
	'Clearance per side': clearance = 0 as Decimal<0, 1.5>,
} = {}): Promise<AMesh> {
	const mating = rackMating({ rodDiameter, fit, clearance, depth })
	const bottomWall = 8
	const height = depth + bottomWall
	const splay = Math.max(28 * (footDegrees / 32), mating.boreRadius * 2 + 1.5)
	const socketCentres = [
		{ id: 'centre-socket', x: 0 },
		{ id: 'left-socket', x: -splay },
		{ id: 'right-socket', x: splay },
	]
	const outer = rectangleProfile(100, 48)
	const holeContours = Object.fromEntries(
		socketCentres.map((socket) => [
			socket.id,
			{ contour: circleProfile(mating.boreRadius * 2, 64, socket.x, 0) },
		])
	)
	const section = (z: number, withHoles: boolean) => ({
		contour: outer,
		origin: v3(0, 0, z),
		xAxis: v3(1, 0, 0),
		yAxis: v3(0, 1, 0),
		...(withHoles ? { holes: holeContours } : {}),
	})
	let hub = (await loftSolid(
		[section(0, false), section(bottomWall, true), section(height, true)],
		{
			events: socketCentres.map((socket) => ({
				kind: 'hole-start' as const,
				pair: 0,
				loop: socket.id,
			})),
		}
	).compute()) as AMesh
	if (showRods) {
		const preview = matingPair(circleProfile(rodDiameter), {
			...matingOptionsFromSelection(
				mating.selection,
				integrationCalibrationRecords(mating.selection)
			),
			length: depth + 80,
			seatingDepth: depth,
			wall: 3,
		})
		const rod = preview.male as unknown as AMesh
		const rods = await Promise.all(
			socketCentres.map(async (socket) => {
				const frame = frameBase({
					origin: v3(socket.x, 0, bottomWall),
					z: v3(0, 0, 1),
					xHint: v3(1, 0, 0),
				})
				return (await frame.place(rod)) as AMesh
			})
		)
		hub = (await union(hub, ...rods).compute()) as AMesh
	}
	return hub
}

/**
 * Print three copies. The flat pad lies on Z=0 and the socket points toward the hub.
 * Match the angle control to the hub when changing the leg splay.
 */
export async function foot({
	'Rod diameter': diameter = 18 as Decimal<10, 30>,
	'Foot angle from vertical': footDegrees = 32 as Decimal<25, 35>,
	'Socket depth': depth = 25 as Decimal<20, 30>,
	'Fit': fit = 'sliding' as 'press' | 'snug' | 'sliding' | 'loose',
	'Clearance per side': clearance = 0 as Decimal<0, 1.5>,
} = {}): Promise<AMesh> {
	const mating = rackMating({ rodDiameter: diameter, fit, clearance, depth })
	const neckOuter = mating.boreRadius + 6
	if (neckOuter >= 25)
		throw new Error(
			`Rod diameter ${diameter} leaves no wall around the foot socket neck (pad radius 25 mm)`
		)
	const tilt = (footDegrees * Math.PI) / 180
	const axis = v3(Math.sin(tilt), 0, Math.cos(tilt))
	// The pad height keeps the tilted socket block above the print bed.
	const padHeight = Math.max(5, (mating.boreRadius + 3) * Math.abs(Math.sin(tilt)))
	const pad = (await cylinder({
		radius: 25,
		height: padHeight,
		segments: 32,
		center: v3(0, 0, padHeight / 2),
	}).compute()) as AMesh
	const socketFrame = frameBase({
		origin: v3(0, 0, padHeight),
		z: axis,
		xHint: v3(Math.cos(tilt), 0, -Math.sin(tilt)),
	})
	// The public mating socket block already carries the resolved blind bore;
	// its bottom opens onto the pad top so the union gives a socketed foot.
	const placedSocket = (await socketFrame.place(mating.socketMesh)) as AMesh
	return (await union(pad, placedSocket).compute()) as AMesh
}

/**
 * Hook fittings for the rack, composed as a public tube collar plus reach arms.
 */
export function centerHooks({
	'Rod diameter': rodDiameter = 18 as Decimal<10, 30>,
	'Hook reach': reach = 65 as Decimal<45, 90>,
	'Socket depth': depth = 25 as Decimal<20, 30>,
	'Fit': fit = 'sliding' as 'press' | 'snug' | 'sliding' | 'loose',
	'Clearance per side': clearance = 0 as Decimal<0, 1.5>,
} = {}): Promise<AMesh> {
	const mating = rackMating({ rodDiameter, fit, clearance, depth })
	return hookFitting(3, reach, 0, depth, mating)
}

/** Closed collar. Slide it over a rod end before assembly. No taper or clamp. */
export function sideHooks({
	'Rod diameter': diameter = 18 as Decimal<10, 30>,
	'Hook reach': reach = 65 as Decimal<45, 90>,
	'Rod angle from vertical': degrees = 12.32842132 as Decimal<0, 20>,
	'Fit': fit = 'sliding' as 'press' | 'snug' | 'sliding' | 'loose',
	'Clearance per side': clearance = 0 as Decimal<0, 1.5>,
} = {}): Promise<AMesh> {
	const mating = rackMating({
		rodDiameter: diameter,
		fit,
		clearance,
		depth: 32,
	})
	return hookFitting(2, reach, (degrees * Math.PI) / 180, undefined, mating)
}

async function hookFitting(
	count: number,
	reach: number,
	tilt: number,
	depth: number | undefined,
	mating: RackMating
): Promise<AMesh> {
	const outerRadius = mating.boreRadius + 6
	if (!(reach > outerRadius))
		throw new Error(`Hook reach ${reach} leaves no arm beyond collar radius ${outerRadius}`)
	const height = depth ?? 32
	const collar = (await tube({
		inner: mating.boreRadius,
		outer: outerRadius,
		height,
		segments: 32,
	}).compute()) as AMesh
	const armLength = reach - outerRadius
	const arm = (await box({
		radius: v3(armLength / 2, 4, 6),
		center: v3(outerRadius + armLength / 2, 0, 0),
	}).compute()) as AMesh
	const angles =
		count === 2 ? [-Math.PI / 3, Math.PI / 3] : [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3]
	const arms = angles.map(
		(a) =>
			frameBase({
				origin: v3(0, 0, 0),
				z: v3(0, 0, 1),
				xHint: v3(Math.cos(a), Math.sin(a), 0),
			}).place(arm) as AMesh
	)
	let mesh = (await union(collar, ...arms).compute()) as AMesh
	if (tilt !== 0) {
		mesh = frameBase({
			origin: v3(0, 0, 0),
			z: v3(Math.sin(tilt), 0, Math.cos(tilt)),
			xHint: v3(Math.cos(tilt), 0, -Math.sin(tilt)),
		}).place(mesh) as AMesh
	}
	return mesh
}
