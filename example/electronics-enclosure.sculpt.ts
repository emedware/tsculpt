/**
 * ## Electronics enclosure
 *
 * Shared controls define the case, board keep-outs, mounting seats, button
 * clearance, ventilation, label, optional gasket and lid fastening. Fit and
 * compensation limits come from the manufacturing descriptors; mating
 * profiles, fastener seats and print joints supply the resolved geometry.
 * Member definitions carry one role and one assembly/print placement for both
 * preview and multipart output.
 */
import {
	type AMesh,
	type Computed,
	ContourBase,
	type Decimal,
	type FrameOptions,
	type Integer,
	box,
	combine,
	frame,
	linearExtrude,
	parameterBucket,
	resolveComputable,
	subtract,
	textContour,
	union,
	v2,
	v3,
} from 'tsculpt'
import {
	compensateMesh,
	correctedHoleSizeMm,
	fastenerSeat,
	manufacturingParameters,
	matingProfiles,
	printJoint,
	resolveMatingAllowance,
} from 'tsculpt/manufacturing'
import fontBase64 from './features/font.mjs'

export { calibrationRecords } from './integration-calibrations.mjs'
export const libraryParameters = manufacturingParameters()

type Fastening = 'insert' | 'snap'

const FONT: Uint8Array = Uint8Array.from(atob(fontBase64), (c) => c.charCodeAt(0))

/** Shared board definition mounted under `board` in every participating export. */
const boardBucket = parameterBucket({
	/** Board length */ length: 60 as Decimal<40, 100>,
	/** Board width */ width: 40 as Decimal<25, 80>,
	/** Board thickness */ thickness: 1.6 as Decimal<0.8, 3>,
})
type BoardInput = typeof boardBucket.Input
/** Narrow footprint projection used where board thickness does not apply (lid, buttons, gasket). */
const footprintBucket = boardBucket.pick('length', 'width')

interface Params {
	boardLength: number
	boardWidth: number
	boardThickness: number
	wall: number
	lidThickness: number
	componentHeight: number
	mountingHoleDiameter: number
	mountingInset: number
	fastening: Fastening
	buttonDiameter: number
	ventCount: number
	ventDiameter: number
	label: string
	gasket: boolean
	gasketThickness: number
	engraveDepth: number
	exploded: number
}

type BoardParams = Pick<Params, 'boardLength' | 'boardWidth' | 'wall'>
type BaseParams = Pick<
	Params,
	| 'boardLength'
	| 'boardWidth'
	| 'boardThickness'
	| 'wall'
	| 'componentHeight'
	| 'mountingHoleDiameter'
	| 'mountingInset'
	| 'fastening'
>
type LidParams = Pick<
	Params,
	| 'boardLength'
	| 'boardWidth'
	| 'wall'
	| 'lidThickness'
	| 'mountingHoleDiameter'
	| 'mountingInset'
	| 'fastening'
	| 'buttonDiameter'
	| 'ventCount'
	| 'ventDiameter'
	| 'label'
	| 'engraveDepth'
>
type PcbParams = Pick<
	Params,
	'boardLength' | 'boardWidth' | 'boardThickness' | 'mountingHoleDiameter' | 'mountingInset'
>
type ButtonParams = Pick<
	Params,
	'boardLength' | 'boardWidth' | 'wall' | 'lidThickness' | 'buttonDiameter'
>
type GasketParams = Pick<Params, 'boardLength' | 'boardWidth' | 'wall' | 'gasketThickness'>

function rectangleProfile(length: number, width: number) {
	return ContourBase.from([
		v2(-length / 2, -width / 2),
		v2(length / 2, -width / 2),
		v2(length / 2, width / 2),
		v2(-length / 2, width / 2),
	])
}

function circleProfile(diameter: number, segments = 32) {
	return ContourBase.from(
		Array.from({ length: segments }, (_, i) => {
			const a = (2 * Math.PI * i) / segments
			return v2((diameter / 2) * Math.cos(a), (diameter / 2) * Math.sin(a))
		})
	)
}

interface ButtonMating {
	pinProfile: ContourBase
	holeProfile: ContourBase
	pinDiameter: number
	holeDiameter: number
	correctedHoleDiameter: number
}

function buttonMating(p: { buttonDiameter: number }): ButtonMating {
	const resolved = matingProfiles(circleProfile(p.buttonDiameter, 32), {
		femaleShare: 0.5,
	})
	const pinDiameter = resolved.dimensions.male.diameterMm
	const holeDiameter = resolved.dimensions.female.diameterMm
	return {
		pinProfile: resolved.maleProfile as ContourBase,
		holeProfile: resolved.femaleProfile as ContourBase,
		pinDiameter,
		holeDiameter,
		correctedHoleDiameter: correctedHoleSizeMm(holeDiameter),
	}
}

function footprint(p: BoardParams) {
	const resolved = matingProfiles(rectangleProfile(p.boardLength, p.boardWidth))
	const innerLength = resolved.dimensions.female.xExtentMm
	const innerWidth = resolved.dimensions.female.yExtentMm
	return {
		innerLength,
		innerWidth,
		outerLength: innerLength + 2 * p.wall,
		outerWidth: innerWidth + 2 * p.wall,
		allowance: (innerLength - p.boardLength) / 2,
	}
}

function baseGeometry(p: BaseParams) {
	const fp = footprint(p)
	const { innerLength, innerWidth, outerLength, outerWidth, allowance } = fp
	const standoff = Math.max(p.wall + 2, 5)
	const interiorHeight = standoff + p.boardThickness + p.componentHeight + allowance
	const baseHeight = p.wall + interiorHeight
	const boardZ = p.wall + standoff
	const fitAllowance = Math.abs(allowance)
	const correctedMountHole = correctedHoleSizeMm(Math.max(1.2, p.mountingHoleDiameter))
	const bossDiameter = Math.min(
		Math.max(
			p.mountingHoleDiameter + 2 * Math.max(1, p.wall * 0.5) + 2 * fitAllowance,
			correctedMountHole + 2 * Math.max(0.8, p.wall * 0.5)
		),
		p.mountingInset * 2 - 0.2
	)
	const mountX = p.boardLength / 2 - p.mountingInset
	const mountY = p.boardWidth / 2 - p.mountingInset
	return {
		innerLength,
		innerWidth,
		outerLength,
		outerWidth,
		standoff,
		interiorHeight,
		baseHeight,
		boardZ,
		bossDiameter,
		mountX,
		mountY,
		fitAllowance,
	}
}

function lidGeometry(p: LidParams) {
	const fp = footprint(p)
	const { outerLength, outerWidth } = fp
	const buttons = buttonMating(p)
	const holeDiameter = buttons.holeDiameter
	const correctedHoleDiameter = buttons.correctedHoleDiameter
	const correctedVentDiameter = correctedHoleSizeMm(p.ventDiameter)
	const mountX = p.boardLength / 2 - p.mountingInset
	const mountY = p.boardWidth / 2 - p.mountingInset
	const buttonRadius = buttons.pinDiameter / 2
	const buttonY = outerWidth / 2 - p.wall - Math.max(buttonRadius, correctedHoleDiameter / 2) - 0.5
	const buttonX = p.boardLength / 4
	const ventY = -p.boardWidth / 4
	const ventSpan = Math.max(0, outerLength - 2 * (p.wall + 1) - correctedVentDiameter)
	return {
		outerLength,
		outerWidth,
		holeDiameter,
		correctedHoleDiameter,
		correctedVentDiameter,
		mountX,
		mountY,
		buttonY,
		buttonX,
		buttonDiameter: buttons.pinDiameter,
		pinProfile: buttons.pinProfile,
		ventY,
		ventSpan,
	}
}

function buttonGeometry(p: ButtonParams) {
	const { outerWidth } = footprint(p)
	const buttons = buttonMating(p)
	const buttonRadius = buttons.pinDiameter / 2
	const buttonY =
		outerWidth / 2 - p.wall - Math.max(buttonRadius, buttons.correctedHoleDiameter / 2) - 0.5
	const buttonX = p.boardLength / 4
	return {
		buttonY,
		buttonX,
		buttonDiameter: buttons.pinDiameter,
		pinProfile: buttons.pinProfile,
		correctedHoleDiameter: buttons.correctedHoleDiameter,
	}
}

function geometry(p: Params) {
	const base = baseGeometry(p)
	const lid = lidGeometry(p)
	const lidBottom = base.baseHeight + (p.gasket ? p.gasketThickness : 0)
	const lidTop = lidBottom + p.lidThickness
	return { ...base, ...lid, lidBottom, lidTop }
}

interface SnapJoint {
	side: number
	male: AMesh
	female: AMesh
}

const SNAP_WIDTH = 6
const SNAP_WALL_MIN = 1.2
const SNAP_CLEARANCE = 0.5
const SNAP_LEAD_IN = 0.5
const SNAP_WALL_MARGIN = 0.2

function snapClearance() {
	return Math.max(0, resolveMatingAllowance({}).perSideMm)
}

function snapSocketWall(clearance: number) {
	return Math.max(SNAP_WALL_MIN, clearance + SNAP_LEAD_IN + SNAP_WALL_MARGIN)
}

function snapJointX(g: { outerLength: number }, clearance: number) {
	// Keep the prong outside the wall for the full wall range and keep the
	// socket bore clear of the wall as compensation/clearance grows.
	return g.outerLength / 2 + SNAP_WIDTH / 2 + Math.max(SNAP_CLEARANCE, clearance)
}

function snapJointOptions(p: { wall: number }, clearance: number) {
	return {
		kind: 'snap' as const,
		engagement: 8,
		stopAllowance: 0.2,
		leadIn: SNAP_LEAD_IN,
		rootRelief: 0.3,
		entryChamfer: 1,
		rootRadius: 1,
		armThickness: 2,
		armWidth: 6,
		hookDepth: 1.2,
		width: SNAP_WIDTH,
		height: Math.max(6, p.wall * 2),
		wall: snapSocketWall(clearance),
		diagnostics: 'silent' as const,
	}
}

function baseSnapJoints(p: BaseParams, g: ReturnType<typeof baseGeometry>): SnapJoint[] {
	if (p.fastening !== 'snap') return []
	const clearance = snapClearance()
	const x = snapJointX(g, clearance)
	const options = snapJointOptions(p, clearance)
	return [-1, 1].map((side) => {
		const result = printJoint({
			...options,
			frame: {
				origin: [side * x, 0, g.baseHeight],
				z: [0, 0, -1],
				xHint: [1, 0, 0],
			},
		})
		return {
			side,
			male: result.male,
			female: result.female,
		}
	})
}

function lidSnapJoints(p: LidParams, g: ReturnType<typeof lidGeometry>): SnapJoint[] {
	if (p.fastening !== 'snap') return []
	const clearance = snapClearance()
	const x = snapJointX(g, clearance)
	const options = snapJointOptions(p, clearance)
	return [-1, 1].map((side) => {
		const result = printJoint({
			...options,
			frame: {
				origin: [side * x, 0, p.lidThickness],
				z: [0, 0, -1],
				xHint: [1, 0, 0],
			},
		})
		return {
			side,
			male: result.male,
			female: result.female,
		}
	})
}

function buildBase(p: BaseParams, g: ReturnType<typeof baseGeometry>): Computed<AMesh> {
	const outer = box({
		radius: v3(g.outerLength / 2, g.outerWidth / 2, g.baseHeight / 2),
		center: v3(0, 0, g.baseHeight / 2),
	})
	const shelled = outer.shell(p.wall)
	const opening = box({
		radius: v3((g.outerLength - 2 * p.wall) / 2, (g.outerWidth - 2 * p.wall) / 2, g.baseHeight / 2),
		center: v3(0, 0, p.wall + g.baseHeight / 2),
	})
	const base = subtract(shelled, opening)

	// Four board mounting seats use the public fastener-seat operation. The
	// seat extends from the board plane to the print bed so no insertion margin
	// is guessed locally. Hole correction is applied once to the seat bore
	// diameters here at feature construction; fastenerSeat adds the resolved
	// fit allowance independently.
	const seatHeight = g.boardZ
	const insertDepth = Math.max(1, Math.min(4, g.standoff * 0.6))
	const seatAllowance = g.fitAllowance
	const minSeatWall = 0.3
	const maxSeatDiameter = Math.max(0.5, g.bossDiameter - 2 * minSeatWall - 2 * seatAllowance)
	const insertNominal = Math.min(Math.max(1, p.mountingHoleDiameter + 1), g.bossDiameter - 1)
	const insertDiameter = Math.min(correctedHoleSizeMm(insertNominal), maxSeatDiameter)
	const pilotNominal = Math.max(1, p.mountingHoleDiameter * 0.6)
	const boundedPilot = Math.max(
		0.5,
		Math.min(correctedHoleSizeMm(pilotNominal), insertDiameter - 0.5)
	)
	const snapPilotDiameter = Math.max(
		0.5,
		Math.min(
			correctedHoleSizeMm(Math.min(p.mountingHoleDiameter, g.bossDiameter - 1)),
			maxSeatDiameter
		)
	)
	const seats: AMesh[] = []
	for (const sx of [-1, 1])
		for (const sy of [-1, 1]) {
			const seatFrame: FrameOptions = {
				origin: v3(sx * g.mountX, sy * g.mountY, g.boardZ),
				z: v3(0, 0, -1),
				xHint: v3(1, 0, 0),
			}
			const seat =
				p.fastening === 'insert'
					? fastenerSeat({
							kind: 'heat-set-insert',
							id: `board-seat-${sx}-${sy}`,
							frame: seatFrame,
							outerDiameter: g.bossDiameter,
							height: seatHeight,
							pilotDiameter: boundedPilot,
							pilotDepth: Math.max(0.5, insertDepth * 0.5),
							insertDiameter,
							insertDepth,
							minWall: minSeatWall,
							diagnostics: 'silent',
							segments: 24,
						})
					: fastenerSeat({
							kind: 'pilot',
							id: `board-seat-${sx}-${sy}`,
							frame: seatFrame,
							outerDiameter: g.bossDiameter,
							height: seatHeight,
							pilotDiameter: snapPilotDiameter,
							pilotDepth: Math.max(0.5, seatHeight - p.wall),
							minWall: minSeatWall,
							diagnostics: 'silent',
							segments: 24,
						})
			seats.push(seat.part)
		}
	let built = union(base, ...seats)
	const joints = baseSnapJoints(p, g)
	if (joints.length > 0) built = union(built, ...joints.map((j) => j.female))
	return compensateMesh(built, undefined, { diagnostics: 'silent' })
}

function buildLid(p: LidParams, g: ReturnType<typeof lidGeometry>): Computed<AMesh> {
	const lidBlock = box({
		radius: v3(g.outerLength / 2, g.outerWidth / 2, p.lidThickness / 2),
		center: v3(0, 0, p.lidThickness / 2),
	})
	const buttonHoleDiameter = g.correctedHoleDiameter
	const holeSpecs: {
		origin: ReturnType<typeof v3>
		z: ReturnType<typeof v3>
		diameter: number
		through: boolean
		segments: number
	}[] = []
	for (const sx of [-1, 1])
		holeSpecs.push({
			origin: v3(sx * g.buttonX, g.buttonY, p.lidThickness),
			z: v3(0, 0, -1),
			// Fit resolution supplies the nominal bore; hole correction is
			// applied once here at construction.
			diameter: buttonHoleDiameter,
			through: true,
			segments: 32,
		})
	if (p.fastening === 'insert') {
		for (const sx of [-1, 1])
			for (const sy of [-1, 1])
				holeSpecs.push({
					origin: v3(sx * g.mountX, sy * g.mountY, p.lidThickness),
					z: v3(0, 0, -1),
					diameter: correctedHoleSizeMm(Math.max(1.2, p.mountingHoleDiameter)),
					through: true,
					segments: 24,
				})
	}
	for (let i = 0; i < p.ventCount; i++) {
		const x = p.ventCount === 1 ? 0 : -g.ventSpan / 2 + (i * g.ventSpan) / (p.ventCount - 1)
		holeSpecs.push({
			origin: v3(x, g.ventY, p.lidThickness),
			z: v3(0, 0, -1),
			diameter: g.correctedVentDiameter,
			through: true,
			segments: 24,
		})
	}
	const holedLid = lidBlock.holes(holeSpecs)

	const safeLabel =
		[...p.label]
			.map((ch) => (ch === 'B' || ch === 'O' || ch === ' ' ? ch : 'O'))
			.join('')
			.trim() || 'BO'
	const labelSize = Math.min(p.lidThickness * 3.2, g.outerWidth * 0.28)
	const labelContour = textContour(safeLabel, {
		font: FONT,
		size: labelSize,
		align: 'center',
	})
	const labelPrism = linearExtrude(labelContour, {
		height: p.engraveDepth + p.lidThickness * 0.1,
	})
	const positioned = labelPrism.translate(v3(0, -labelSize * 0.35, p.lidThickness - p.engraveDepth))
	let lid = subtract(holedLid, positioned)

	const joints = lidSnapJoints(p, g)
	if (joints.length > 0) {
		const tabs = joints.map((joint) =>
			box({
				radius: v3(2.5, 4, p.lidThickness / 2),
				center: v3(joint.side * (g.outerLength / 2 + 1.5), 0, p.lidThickness / 2),
			})
		)
		lid = union(lid, ...tabs, ...joints.map((j) => j.male))
	}
	return compensateMesh(lid, undefined, { diagnostics: 'silent' })
}

function buildPcb(p: PcbParams): Computed<AMesh> {
	const board = box({
		radius: v3(p.boardLength / 2, p.boardWidth / 2, p.boardThickness / 2),
		center: v3(0, 0, p.boardThickness / 2),
	})
	const mx = p.boardLength / 2 - p.mountingInset
	const my = p.boardWidth / 2 - p.mountingInset
	const specs = []
	for (const sx of [-1, 1])
		for (const sy of [-1, 1])
			specs.push({
				origin: v3(sx * mx, sy * my, p.boardThickness),
				z: v3(0, 0, -1),
				diameter: p.mountingHoleDiameter,
				through: true,
				segments: 24,
			})
	return board.holes(specs)
}

function buildButtons(p: ButtonParams, g: ReturnType<typeof buttonGeometry>): Computed<AMesh> {
	const length = p.lidThickness + 6
	const buttons = [-1, 1].map((sx) =>
		linearExtrude(g.pinProfile, { height: length }).translate(v3(sx * g.buttonX, g.buttonY, 0))
	)
	const united = union(buttons[0]!, ...buttons.slice(1))
	return compensateMesh(united, undefined, { diagnostics: 'silent' })
}

function buildGasket(p: GasketParams): Computed<AMesh> {
	const width = Math.max(1.2, p.wall * 1.5)
	const { outerLength, outerWidth } = footprint(p)
	const outer = box({
		radius: v3(outerLength / 2, outerWidth / 2, p.gasketThickness / 2),
		center: v3(0, 0, p.gasketThickness / 2),
	})
	const inner = box({
		radius: v3(outerLength / 2 - width, outerWidth / 2 - width, p.gasketThickness / 2 + 0.2),
		center: v3(0, 0, p.gasketThickness / 2),
	})
	const plate = subtract(outer, inner)
	return compensateMesh(plate, undefined, { diagnostics: 'silent' })
}

interface Parts {
	base: Computed<AMesh>
	lid: Computed<AMesh>
	pcb: Computed<AMesh>
	buttons: Computed<AMesh>
	gasket: Computed<AMesh>
	g: ReturnType<typeof geometry>
	p: Params
}

function buildAll(p: Params): Parts {
	const g = geometry(p)
	return {
		base: buildBase(p, g),
		lid: buildLid(p, g),
		pcb: buildPcb(p),
		buttons: buildButtons(p, g),
		gasket: buildGasket(p),
		g,
		p,
	}
}

interface EnclosureMember {
	id: string
	name: string
	role: 'printable' | 'reference'
	geometry: Computed<AMesh>
	assemblyTransform: FrameOptions
	printTransform: FrameOptions
}

function memberDefinitions(parts: Parts, exploded: number): EnclosureMember[] {
	const { g, p } = parts
	const lift = exploded
	return [
		{
			id: 'base',
			name: 'Enclosure base',
			role: 'printable',
			geometry: parts.base,
			assemblyTransform: {},
			printTransform: {},
		},
		...(p.gasket
			? [
					{
						id: 'gasket',
						name: 'Enclosure gasket',
						role: 'printable' as const,
						geometry: parts.gasket,
						assemblyTransform: { origin: v3(0, 0, g.baseHeight + lift) },
						printTransform: { origin: v3(g.outerLength + 20, 0, 0) },
					},
				]
			: []),
		{
			id: 'lid',
			name: 'Enclosure lid',
			role: 'printable',
			geometry: parts.lid,
			assemblyTransform: { origin: v3(0, 0, g.lidBottom + lift * 2) },
			printTransform: { origin: v3(0, g.outerWidth + 20, 0) },
		},
		{
			id: 'pcb',
			name: 'Reference board',
			role: 'reference',
			geometry: parts.pcb,
			assemblyTransform: { origin: v3(0, 0, g.boardZ + lift) },
			printTransform: {},
		},
		{
			id: 'buttons',
			name: 'Enclosure buttons',
			role: 'printable',
			geometry: parts.buttons,
			assemblyTransform: {
				origin: v3(0, 0, g.lidBottom + p.lidThickness / 2 - 3 + lift * 2),
			},
			printTransform: { origin: v3(g.outerLength + 20, g.outerWidth + 20, 0) },
		},
	]
}

function buildEnclosure(p: Params): Computed<AMesh> {
	const parts = buildAll(p)
	const members = memberDefinitions(parts, p.exploded)
	return combine(...members.map((member) => frame(member.assemblyTransform).place(member.geometry)))
}

export async function multipart({
	board = {},
	/** Wall thickness */ wall = 2 as Decimal<1.2, 4>,
	/** Lid thickness */ lidThickness = 1.6 as Decimal<1, 3>,
	/** Component height */ componentHeight = 8 as Decimal<3, 20>,
	/** Mounting hole diameter */ mountingHoleDiameter = 3 as Decimal<2, 5>,
	/** Mounting inset */ mountingInset = 6 as Decimal<4, 12>,
	/** Fastening */ fastening = 'insert' as 'insert' | 'snap',
	/** Button diameter */ buttonDiameter = 8 as Decimal<3, 12>,
	/** Vent count */ ventCount = 5 as Integer<1, 8>,
	/** Vent diameter */ ventDiameter = 2.5 as Decimal<1.5, 4>,
	/** Label */ label = 'BO' as 'BO' | 'BB' | 'OO' | 'BOB' | 'OBO',
	/** Gasket */ gasket = true as boolean,
	/** Gasket thickness */ gasketThickness = 1.2 as Decimal<0.6, 2.5>,
	/** Engrave depth */ engraveDepth = 0.4 as Decimal<0.1, 0.8>,
	/** Exploded */ exploded = 0 as Decimal<0, 100>,
}: { board?: BoardInput } & Record<string, any> = {}) {
	const { length: boardLength, width: boardWidth, thickness: boardThickness } = boardBucket(board)
	const p: Params = {
		boardLength,
		boardWidth,
		boardThickness,
		wall,
		lidThickness,
		componentHeight,
		mountingHoleDiameter,
		mountingInset,
		fastening,
		buttonDiameter,
		ventCount,
		ventDiameter,
		label,
		gasket,
		gasketThickness,
		engraveDepth,
		exploded,
	}
	const parts = buildAll(p)
	const printable = memberDefinitions(parts, p.exploded).filter(
		(member) => member.role === 'printable'
	)
	const resolved = await Promise.all(
		printable.map(async (member) => ({
			...member,
			mesh: await resolveComputable(member.geometry),
		}))
	)
	return {
		parts: resolved.map(({ id, name, mesh }) => ({ id, name, mesh })),
		placements: resolved.map(({ id, name, assemblyTransform, printTransform }) => ({
			id,
			name,
			partId: id,
			assemblyTransform,
			printTransform,
		})),
	}
}

export function assembly({
	board = {},
	/** Wall thickness */ wall = 2 as Decimal<1.2, 4>,
	/** Lid thickness */ lidThickness = 1.6 as Decimal<1, 3>,
	/** Component height */ componentHeight = 8 as Decimal<3, 20>,
	/** Mounting hole diameter */ mountingHoleDiameter = 3 as Decimal<2, 5>,
	/** Mounting inset */ mountingInset = 6 as Decimal<4, 12>,
	/** Fastening */ fastening = 'insert' as 'insert' | 'snap',
	/** Button diameter */ buttonDiameter = 8 as Decimal<3, 12>,
	/** Vent count */ ventCount = 5 as Integer<1, 8>,
	/** Vent diameter */ ventDiameter = 2.5 as Decimal<1.5, 4>,
	/** Label */ label = 'BO' as 'BO' | 'BB' | 'OO' | 'BOB' | 'OBO',
	/** Gasket */ gasket = true as boolean,
	/** Gasket thickness */ gasketThickness = 1.2 as Decimal<0.6, 2.5>,
	/** Engrave depth */ engraveDepth = 0.4 as Decimal<0.1, 0.8>,
	/** Exploded */ exploded = 0 as Decimal<0, 100>,
}: { board?: BoardInput } & Record<string, any> = {}): Computed<AMesh> {
	const { length: boardLength, width: boardWidth, thickness: boardThickness } = boardBucket(board)
	const p: Params = {
		boardLength,
		boardWidth,
		boardThickness,
		wall,
		lidThickness,
		componentHeight,
		mountingHoleDiameter,
		mountingInset,
		fastening,
		buttonDiameter,
		ventCount,
		ventDiameter,
		label,
		gasket,
		gasketThickness,
		engraveDepth,
		exploded,
	}
	return buildEnclosure(p)
}
export default assembly

export function exploded({
	board = {},
	/** Wall thickness */ wall = 2 as Decimal<1.2, 4>,
	/** Lid thickness */ lidThickness = 1.6 as Decimal<1, 3>,
	/** Component height */ componentHeight = 8 as Decimal<3, 20>,
	/** Mounting hole diameter */ mountingHoleDiameter = 3 as Decimal<2, 5>,
	/** Mounting inset */ mountingInset = 6 as Decimal<4, 12>,
	/** Fastening */ fastening = 'insert' as 'insert' | 'snap',
	/** Button diameter */ buttonDiameter = 8 as Decimal<3, 12>,
	/** Vent count */ ventCount = 5 as Integer<1, 8>,
	/** Vent diameter */ ventDiameter = 2.5 as Decimal<1.5, 4>,
	/** Label */ label = 'BO' as 'BO' | 'BB' | 'OO' | 'BOB' | 'OBO',
	/** Gasket */ gasket = true as boolean,
	/** Gasket thickness */ gasketThickness = 1.2 as Decimal<0.6, 2.5>,
	/** Engrave depth */ engraveDepth = 0.4 as Decimal<0.1, 0.8>,
}: { board?: BoardInput } & Record<string, any> = {}): Computed<AMesh> {
	const { length: boardLength, width: boardWidth, thickness: boardThickness } = boardBucket(board)
	const p: Params = {
		boardLength,
		boardWidth,
		boardThickness,
		wall,
		lidThickness,
		componentHeight,
		mountingHoleDiameter,
		mountingInset,
		fastening,
		buttonDiameter,
		ventCount,
		ventDiameter,
		label,
		gasket,
		gasketThickness,
		engraveDepth,
		exploded: 25,
	}
	return buildEnclosure(p)
}

export function base({
	board = {},
	/** Wall thickness */ wall = 2 as Decimal<1.2, 4>,
	/** Component height */ componentHeight = 8 as Decimal<3, 20>,
	/** Mounting hole diameter */ mountingHoleDiameter = 3 as Decimal<2, 5>,
	/** Mounting inset */ mountingInset = 6 as Decimal<4, 12>,
	/** Fastening */ fastening = 'insert' as 'insert' | 'snap',
}: { board?: BoardInput } & Record<string, any> = {}): Computed<AMesh> {
	const { length: boardLength, width: boardWidth, thickness: boardThickness } = boardBucket(board)
	const p: BaseParams = {
		boardLength,
		boardWidth,
		boardThickness,
		wall,
		componentHeight,
		mountingHoleDiameter,
		mountingInset,
		fastening,
	}
	return buildBase(p, baseGeometry(p))
}

export function lid({
	board = {},
	/** Wall thickness */ wall = 2 as Decimal<1.2, 4>,
	/** Lid thickness */ lidThickness = 1.6 as Decimal<1, 3>,
	/** Mounting hole diameter */ mountingHoleDiameter = 3 as Decimal<2, 5>,
	/** Mounting inset */ mountingInset = 6 as Decimal<4, 12>,
	/** Fastening */ fastening = 'insert' as 'insert' | 'snap',
	/** Button diameter */ buttonDiameter = 8 as Decimal<3, 12>,
	/** Vent count */ ventCount = 5 as Integer<1, 8>,
	/** Vent diameter */ ventDiameter = 2.5 as Decimal<1.5, 4>,
	/** Label */ label = 'BO' as 'BO' | 'BB' | 'OO' | 'BOB' | 'OBO',
	/** Engrave depth */ engraveDepth = 0.4 as Decimal<0.1, 0.8>,
}: { board?: BoardInput } & Record<string, any> = {}): Computed<AMesh> {
	const { length: boardLength, width: boardWidth } = footprintBucket(board)
	const p: LidParams = {
		boardLength,
		boardWidth,
		wall,
		lidThickness,
		mountingHoleDiameter,
		mountingInset,
		fastening,
		buttonDiameter,
		ventCount,
		ventDiameter,
		label,
		engraveDepth,
	}
	return buildLid(p, lidGeometry(p))
}

export function pcb({
	board = {},
	/** Mounting hole diameter */ mountingHoleDiameter = 3 as Decimal<2, 5>,
	/** Mounting inset */ mountingInset = 6 as Decimal<4, 12>,
}: { board?: BoardInput } & Record<string, any> = {}): Computed<AMesh> {
	const { length: boardLength, width: boardWidth, thickness: boardThickness } = boardBucket(board)
	const p: PcbParams = {
		boardLength,
		boardWidth,
		boardThickness,
		mountingHoleDiameter,
		mountingInset,
	}
	return buildPcb(p)
}

export function buttons({
	board = {},
	/** Wall thickness */ wall = 2 as Decimal<1.2, 4>,
	/** Lid thickness */ lidThickness = 1.6 as Decimal<1, 3>,
	/** Button diameter */ buttonDiameter = 8 as Decimal<3, 12>,
}: { board?: BoardInput } & Record<string, any> = {}): Computed<AMesh> {
	const { length: boardLength, width: boardWidth } = footprintBucket(board)
	const p: ButtonParams = {
		boardLength,
		boardWidth,
		wall,
		lidThickness,
		buttonDiameter,
	}
	return buildButtons(p, buttonGeometry(p))
}

export function gasket({
	board = {},
	/** Wall thickness */ wall = 2 as Decimal<1.2, 4>,
	/** Gasket thickness */ gasketThickness = 1.2 as Decimal<0.6, 2.5>,
}: { board?: BoardInput } & Record<string, any> = {}): Computed<AMesh> {
	const { length: boardLength, width: boardWidth } = footprintBucket(board)
	const p: GasketParams = {
		boardLength,
		boardWidth,
		wall,
		gasketThickness,
	}
	return buildGasket(p)
}
