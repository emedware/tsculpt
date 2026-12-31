/**
 * ## Articulated arm
 *
 * A two-link planar arm with shoulder and elbow revolute joints. Shared
 * controls drive both links, the base, pins and the obstructed travel check.
 */
import {
	type AMesh,
	ContourBase,
	type Decimal,
	MeshBase,
	box,
	cylinder,
	exportMultipart,
	frameBase,
	holesMesh,
	info,
	union,
	v2,
	v3,
} from 'tsculpt'
import { checkAssemblyPath, matingPair } from 'tsculpt/manufacturing'

interface Params {
	shoulder: number
	elbow: number
	upperLength: number
	lowerLength: number
	linkWidth: number
	linkThickness: number
	pinDiameter: number
	play: number
	baseDiameter: number
	obstruction: boolean
}

type BaseParams = Pick<Params, 'linkWidth' | 'linkThickness' | 'pinDiameter' | 'play' | 'baseDiameter'>
type LinkParams = Pick<Params, 'linkWidth' | 'linkThickness' | 'pinDiameter' | 'play'>
type JointParams = Pick<Params, 'shoulder' | 'elbow' | 'upperLength' | 'lowerLength'>

const FLANGE_HEIGHT = 8
const SHOULDER_OFFSET = 14

function jointGeometry(p: JointParams) {
	const shoulderRad = (p.shoulder * Math.PI) / 180
	const elbowRad = (p.elbow * Math.PI) / 180
	const totalRad = shoulderRad + elbowRad
	const shoulderZ = FLANGE_HEIGHT + SHOULDER_OFFSET
	const shoulder = v3(0, 0, shoulderZ)
	const elbow = v3(
		p.upperLength * Math.sin(shoulderRad),
		0,
		shoulderZ + p.upperLength * Math.cos(shoulderRad)
	)
	const tip = v3(
		elbow.x + p.lowerLength * Math.sin(totalRad),
		0,
		elbow.z + p.lowerLength * Math.cos(totalRad)
	)
	return { shoulderRad, elbowRad, totalRad, shoulderZ, shoulder, elbow, tip }
}

/** Resolve the nominal pin and matching bore from one public mating fit. */
function armMating(p: Pick<Params, 'pinDiameter' | 'play'>) {
	const n = 32
	const profile = ContourBase.from(
		Array.from({ length: n }, (_, i) => {
			const a = (2 * Math.PI * i) / n
			return v2((p.pinDiameter / 2) * Math.cos(a), (p.pinDiameter / 2) * Math.sin(a))
		})
	)
	const pair = matingPair(profile, { clearance: p.play, length: 1, wall: 1 })
	const report = pair.report
	return {
		pinDiameter: report.nominalPinDiameterMm,
		holeDiameter: report.nominalBoreDiameterMm,
		holeRadius: report.nominalBoreDiameterMm / 2,
		allowance: report.requestedClearancePerSideMm,
		report,
	}
}

function baseGeometry(p: BaseParams) {
	const mating = armMating(p)
	const flangeHeight = FLANGE_HEIGHT
	const earThickness = 4
	const earGap = mating.allowance
	const earHalfY = p.linkThickness / 2 + earGap + earThickness / 2
	const shoulderZ = FLANGE_HEIGHT + SHOULDER_OFFSET
	const earTop = shoulderZ + p.linkWidth / 2 + 6
	const earBottom = flangeHeight - 1
	const earWidth = Math.max(p.linkWidth + 8, mating.holeDiameter + 8)
	return {
		flangeHeight,
		earThickness,
		earHalfY,
		shoulderZ,
		earTop,
		earBottom,
		earWidth,
		holeDiameter: mating.holeDiameter,
		holeRadius: mating.holeRadius,
		mating,
	}
}

function armGeometry(p: Params) {
	const base = baseGeometry(p)
	const earGap = base.mating.allowance
	const link2Y = p.linkThickness + base.earThickness + 2 * earGap
	const { shoulderRad, elbowRad, totalRad, shoulder, elbow, tip } = jointGeometry(p)
	return {
		...base,
		link2Y,
		shoulderRad,
		elbowRad,
		totalRad,
		shoulder,
		elbow,
		tip,
	}
}

function linkFrame(origin: { x: number; y: number; z: number }, angle: number) {
	const s = Math.sin(angle)
	const c = Math.cos(angle)
	return frameBase({
		origin: v3(origin.x, origin.y, origin.z),
		z: v3(-c, 0, s),
		xHint: v3(s, 0, c),
	})
}

async function buildLink(
	length: number,
	p: LinkParams,
	withTipHole = true
): Promise<AMesh> {
	const mating = armMating(p)
	const holeRadius = mating.holeRadius
	const endPad = Math.max(p.linkWidth * 0.5, holeRadius + 3)
	const body = await box({
		radius: v3(length / 2 + endPad, p.linkThickness / 2, p.linkWidth / 2),
		center: v3(length / 2, 0, 0),
	}).compute()
	const specs = [
		{
			origin: v3(0, -p.linkThickness / 2, 0),
			z: v3(0, 1, 0),
			diameter: mating.holeDiameter,
			through: true,
			segments: 32,
		},
	]
	if (withTipHole)
		specs.push({
			origin: v3(length, -p.linkThickness / 2, 0),
			z: v3(0, 1, 0),
			diameter: mating.holeDiameter,
			through: true,
			segments: 32,
		})
	return (await holesMesh(body, specs)) as AMesh
}

async function buildBase(p: BaseParams, g: ReturnType<typeof baseGeometry>): Promise<AMesh> {
	const flange = await cylinder({
		radius: p.baseDiameter / 2,
		height: g.flangeHeight,
		center: v3(0, 0, g.flangeHeight / 2),
		segments: 64,
	}).compute()
	const earHeight = g.earTop - g.earBottom
	const earCenterZ = (g.earTop + g.earBottom) / 2
	const ears: AMesh[] = []
	for (const sy of [-1, 1]) {
		const y = sy * g.earHalfY
		const earBody = await box({
			radius: v3(g.earWidth / 2, g.earThickness / 2, earHeight / 2),
			center: v3(0, y, earCenterZ),
		}).compute()
		const holed = (await holesMesh(earBody, [
			{
				origin: [0, y - g.earThickness / 2, g.shoulderZ],
				z: [0, 1, 0],
				diameter: g.holeDiameter,
				through: true,
				segments: 32,
			},
		])) as AMesh
		ears.push(holed)
	}
	return (await union(flange, ...ears).compute()) as AMesh
}

async function buildPin(diameter: number, length: number): Promise<AMesh> {
	return (await cylinder({
		radius: diameter / 2,
		height: length,
		center: v3(0, 0, 0),
		segments: 32,
	}).compute()) as AMesh
}

interface ArmModels {
	p: Params
	g: ReturnType<typeof armGeometry>
	base: AMesh
	link1: AMesh
	link2: AMesh
	basePin: AMesh
	elbowPin: AMesh
	tipPin: AMesh
	obstacle: AMesh
}

function pinLengths(p: Params, g: ReturnType<typeof armGeometry>) {
	const shoulderLength = 2 * (g.earHalfY + g.earThickness / 2) + 2
	const elbowMin = -p.linkThickness / 2 - 0.5
	const elbowMax = g.link2Y + p.linkThickness / 2 + 0.5
	const elbowLength = elbowMax - elbowMin
	const tipLength = p.linkThickness + 1
	return {
		shoulderLength,
		elbowLength,
		elbowCenterY: (elbowMin + elbowMax) / 2,
		tipLength,
	}
}

function obstacleCentre(p: JointParams) {
	const joint = jointGeometry(p)
	const obstacleAngle = joint.shoulderRad + joint.elbowRad / 2
	const obstacleRadius = p.lowerLength * 0.55
	return v3(
		joint.elbow.x + obstacleRadius * Math.sin(obstacleAngle),
		0,
		joint.elbow.z + obstacleRadius * Math.cos(obstacleAngle)
	)
}

async function buildModels(p: Params): Promise<ArmModels> {
	const g = armGeometry(p)
	const obstacleCenter = obstacleCentre(p)
	const [base, link1, link2, basePin, elbowPin, tipPin, obstacle] = await Promise.all([
		buildBase(p, g),
		buildLink(p.upperLength, p),
		buildLink(p.lowerLength, p),
		buildPin(p.pinDiameter, pinLengths(p, g).shoulderLength),
		buildPin(p.pinDiameter, pinLengths(p, g).elbowLength),
		buildPin(p.pinDiameter, pinLengths(p, g).tipLength),
		box({
			radius: v3(5, 5, 5),
			center: obstacleCenter,
		}).compute() as Promise<AMesh>,
	])
	return { p, g, base, link1, link2, basePin, elbowPin, tipPin, obstacle }
}

function placedParts(models: ArmModels) {
	const { p, g } = models
	const lengths = pinLengths(p, g)
	const f1 = linkFrame(g.shoulder, g.shoulderRad)
	const f2 = linkFrame(v3(g.elbow.x, g.link2Y, g.elbow.z), g.totalRad)
	const shoulderPinFrame = frameBase({
		origin: v3(g.shoulder.x, 0, g.shoulder.z),
		z: v3(0, 1, 0),
		xHint: v3(1, 0, 0),
	})
	const elbowPinFrame = frameBase({
		origin: v3(g.elbow.x, lengths.elbowCenterY, g.elbow.z),
		z: v3(0, 1, 0),
		xHint: v3(1, 0, 0),
	})
	const tipPinFrame = frameBase({
		origin: v3(g.tip.x, g.link2Y, g.tip.z),
		z: v3(0, 1, 0),
		xHint: v3(1, 0, 0),
	})
	return {
		f1,
		f2,
		shoulderPinFrame,
		elbowPinFrame,
		tipPinFrame,
		base: models.base,
		link1: f1.place(models.link1),
		link2: f2.place(models.link2),
		basePin: shoulderPinFrame.place(models.basePin),
		elbowPin: elbowPinFrame.place(models.elbowPin),
		tipPin: tipPinFrame.place(models.tipPin),
	}
}

function combine(meshes: AMesh[]): AMesh {
	const vectors = meshes.flatMap((mesh) => mesh.vectors)
	const faces: [number, number, number][] = []
	let offset = 0
	for (const mesh of meshes) {
		for (const face of mesh.faces) faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
		offset += mesh.vectors.length
	}
	return MeshBase.preservingTopology(faces, vectors) as unknown as AMesh
}

async function buildArm(p: Params): Promise<AMesh> {
	const models = await buildModels(p)
	const placed = placedParts(models)
	const pls = [
		{
			id: 'base',
			name: 'Arm base',
			partId: 'base',
			assemblyTransform: frameBase(),
			printTransform: frameBase(),
		},
		{
			id: 'link1',
			name: 'Arm lower link',
			partId: 'link1',
			assemblyTransform: placed.f1,
			printTransform: frameBase({ origin: v3(80, 0, 0) }),
		},
		{
			id: 'link2',
			name: 'Arm upper link',
			partId: 'link2',
			assemblyTransform: placed.f2,
			printTransform: frameBase({ origin: v3(80, 30, 0) }),
		},
		{
			id: 'base-pin',
			name: 'Shoulder pin',
			partId: 'basePin',
			assemblyTransform: placed.shoulderPinFrame,
			printTransform: frameBase({ origin: v3(0, 60, 0) }),
		},
		{
			id: 'elbow-pin',
			name: 'Elbow pin',
			partId: 'elbowPin',
			assemblyTransform: placed.elbowPinFrame,
			printTransform: frameBase({ origin: v3(20, 60, 0) }),
		},
		{
			id: 'tip-pin',
			name: 'Tip pin',
			partId: 'tipPin',
			assemblyTransform: placed.tipPinFrame,
			printTransform: frameBase({ origin: v3(40, 60, 0) }),
		},
	]
	const exported = exportMultipart({
		parts: [
			{ id: 'base', name: 'Arm base', mesh: models.base },
			{ id: 'link1', name: 'Arm lower link', mesh: models.link1 },
			{ id: 'link2', name: 'Arm upper link', mesh: models.link2 },
			{ id: 'basePin', name: 'Shoulder pin', mesh: models.basePin },
			{ id: 'elbowPin', name: 'Elbow pin', mesh: models.elbowPin },
			{ id: 'tipPin', name: 'Tip pin', mesh: models.tipPin },
		],
		placements: pls,
		format: 'both',
	})
	const mating = models.g.mating
	info`arm export: ${exported.manifest.definitions.length} definitions, ${exported.manifest.placements.length} placements, shoulder ${p.shoulder}°, elbow ${p.elbow}°, tip [${models.g.tip.x.toFixed(2)}, ${models.g.tip.z.toFixed(2)}], pin Ø${mating.pinDiameter.toFixed(3)} mm, hole Ø${mating.holeDiameter.toFixed(3)} mm, allowance ${mating.allowance.toFixed(3)} mm per side (${mating.report.allowanceSource})`
	const meshes: AMesh[] = [
		placed.base,
		placed.link1,
		placed.link2,
		placed.basePin,
		placed.elbowPin,
		placed.tipPin,
	]
	if (p.obstruction) {
		const g = models.g
		// Elbow joint travel 0..elbowRad with the shoulder held at its configured
		// angle: the upper link starts at the shoulder-frame orientation and
		// rotates about the actual elbow pivot.
		const startFrame = linkFrame(g.elbow, g.shoulderRad)
		const moving = startFrame.place(models.link2)
		const report = checkAssemblyPath({
			moving: { id: 'upper-link', mesh: moving },
			obstacles: [{ id: 'deliberate-obstacle', mesh: models.obstacle }],
			path: {
				kind: 'rotate',
				axis: [0, 1, 0],
				origin: [g.elbow.x, 0, g.elbow.z],
				fromAngle: 0,
				toAngle: g.elbowRad,
			},
			samples: 12,
			diagnostics: 'warn',
		})
		const first = report.collisions[0]
		info`arm path check: elbow joint 0..${p.elbow}° about pivot [${g.elbow.x.toFixed(2)}, ${g.elbow.z.toFixed(2)}], ${report.status}, minimum gap ${report.minimumGapMm === null ? 'n/a' : report.minimumGapMm.toFixed(3)} mm, collisions ${report.collisions.length}${first ? `, first pose t=${first.poseT.toFixed(3)} gap ${first.measuredGapMm.toFixed(3)} mm` : ''}`
		meshes.push(models.obstacle)
	}
	return combine(meshes)
}

export async function assembly({
	'Shoulder angle': shoulder = 30 as Decimal<-60, 60>,
	'Elbow angle': elbow = 60 as Decimal<-120, 120>,
	'Upper link length': upperLength = 60 as Decimal<35, 100>,
	'Lower link length': lowerLength = 50 as Decimal<30, 90>,
	'Link width': linkWidth = 16 as Decimal<10, 30>,
	'Link thickness': linkThickness = 8 as Decimal<5, 16>,
	'Pin diameter': pinDiameter = 6 as Decimal<3, 8>,
	'Pin play': play = 0.2 as Decimal<0.1, 0.6>,
	'Base diameter': baseDiameter = 50 as Decimal<35, 80>,
	'Obstruction': obstruction = false as boolean,
} = {}): Promise<AMesh> {
	const p: Params = {
		shoulder,
		elbow,
		upperLength,
		lowerLength,
		linkWidth,
		linkThickness,
		pinDiameter,
		play,
		baseDiameter,
		obstruction,
	}
	return buildArm(p)
}
export default assembly

export async function obstructed({
	'Shoulder angle': shoulder = 30 as Decimal<-60, 60>,
	'Elbow angle': elbow = 60 as Decimal<-120, 120>,
	'Upper link length': upperLength = 60 as Decimal<35, 100>,
	'Lower link length': lowerLength = 50 as Decimal<30, 90>,
	'Link width': linkWidth = 16 as Decimal<10, 30>,
	'Link thickness': linkThickness = 8 as Decimal<5, 16>,
	'Pin diameter': pinDiameter = 6 as Decimal<3, 8>,
	'Pin play': play = 0.2 as Decimal<0.1, 0.6>,
	'Base diameter': baseDiameter = 50 as Decimal<35, 80>,
} = {}): Promise<AMesh> {
	const p: Params = {
		shoulder,
		elbow,
		upperLength,
		lowerLength,
		linkWidth,
		linkThickness,
		pinDiameter,
		play,
		baseDiameter,
		obstruction: true,
	}
	return buildArm(p)
}

export async function base({
	'Link width': linkWidth = 16 as Decimal<10, 30>,
	'Link thickness': linkThickness = 8 as Decimal<5, 16>,
	'Pin diameter': pinDiameter = 6 as Decimal<3, 8>,
	'Pin play': play = 0.2 as Decimal<0.1, 0.6>,
	'Base diameter': baseDiameter = 50 as Decimal<35, 80>,
} = {}): Promise<AMesh> {
	const p: BaseParams = { linkWidth, linkThickness, pinDiameter, play, baseDiameter }
	return buildBase(p, baseGeometry(p))
}

export async function link1({
	'Upper link length': upperLength = 60 as Decimal<35, 100>,
	'Link width': linkWidth = 16 as Decimal<10, 30>,
	'Link thickness': linkThickness = 8 as Decimal<5, 16>,
	'Pin diameter': pinDiameter = 6 as Decimal<3, 8>,
	'Pin play': play = 0.2 as Decimal<0.1, 0.6>,
} = {}): Promise<AMesh> {
	const p: LinkParams = { linkWidth, linkThickness, pinDiameter, play }
	return buildLink(upperLength, p)
}

export async function link2({
	'Lower link length': lowerLength = 50 as Decimal<30, 90>,
	'Link width': linkWidth = 16 as Decimal<10, 30>,
	'Link thickness': linkThickness = 8 as Decimal<5, 16>,
	'Pin diameter': pinDiameter = 6 as Decimal<3, 8>,
	'Pin play': play = 0.2 as Decimal<0.1, 0.6>,
} = {}): Promise<AMesh> {
	const p: LinkParams = { linkWidth, linkThickness, pinDiameter, play }
	return buildLink(lowerLength, p)
}

export const lowerLink = link1
export const upperLink = link2

export async function pin({
	'Pin diameter': pinDiameter = 6 as Decimal<3, 8>,
	'Link thickness': linkThickness = 8 as Decimal<5, 16>,
} = {}): Promise<AMesh> {
	return buildPin(pinDiameter, linkThickness + 1)
}
export const basePin = pin
export const elbowPin = pin
export const tipPin = pin

export async function obstacle({
	'Shoulder angle': shoulder = 30 as Decimal<-60, 60>,
	'Elbow angle': elbow = 60 as Decimal<-120, 120>,
	'Upper link length': upperLength = 60 as Decimal<35, 100>,
	'Lower link length': lowerLength = 50 as Decimal<30, 90>,
} = {}): Promise<AMesh> {
	const p: JointParams = { shoulder, elbow, upperLength, lowerLength }
	return box({
		radius: v3(5, 5, 5),
		center: obstacleCentre(p),
	}).compute() as Promise<AMesh>
}
