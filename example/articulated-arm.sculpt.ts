/**
 * ## Articulated arm
 *
 * A two-link planar arm with shoulder and elbow revolute joints. Shared
 * controls drive both links, the base, pins and the obstructed travel check.
 * Member geometry, roles and assembly/print frames are defined once and shared
 * by the preview and multipart export.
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
	frameBase,
	info,
	inspect,
	resolveComputable,
	union,
	v2,
	v3,
} from 'tsculpt'
import { type MatingProfilesResult, checkAssemblyPath, matingProfiles } from 'tsculpt/manufacturing'
import { assemblyPathMessage } from './integration-reports.mjs'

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

type BaseParams = Pick<
	Params,
	'linkWidth' | 'linkThickness' | 'pinDiameter' | 'play' | 'baseDiameter'
>
type LinkParams = Pick<Params, 'linkWidth' | 'linkThickness' | 'pinDiameter' | 'play'>
type JointParams = Pick<Params, 'shoulder' | 'elbow' | 'upperLength' | 'lowerLength'>

const FLANGE_HEIGHT = 8
const SHOULDER_OFFSET = 14

function circleProfile(diameter: number, segments = 32) {
	return ContourBase.from(
		Array.from({ length: segments }, (_, i) => {
			const a = (2 * Math.PI * i) / segments
			return v2((diameter / 2) * Math.cos(a), (diameter / 2) * Math.sin(a))
		})
	)
}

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

/** Resolve matching pin and bore profiles from one public mating fit. */
function armMating(p: Pick<Params, 'pinDiameter' | 'play'>) {
	const profile = circleProfile(p.pinDiameter)
	const resolved: MatingProfilesResult = matingProfiles(profile, { clearance: p.play })
	const pinDiameter = resolved.dimensions.male.diameterMm
	const holeDiameter = resolved.dimensions.female.diameterMm
	return {
		pinProfile: resolved.maleProfile as ContourBase,
		holeProfile: resolved.femaleProfile as ContourBase,
		pinDiameter,
		holeDiameter,
		holeRadius: holeDiameter / 2,
		allowance: p.play,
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

function linkFrameOptions(
	origin: { x: number; y: number; z: number },
	angle: number
): FrameOptions {
	const s = Math.sin(angle)
	const c = Math.cos(angle)
	return {
		origin: v3(origin.x, origin.y, origin.z),
		z: v3(-c, 0, s),
		xHint: v3(s, 0, c),
	}
}

function buildLink(length: number, p: LinkParams, withTipHole = true): Computed<AMesh> {
	const mating = armMating(p)
	const holeRadius = mating.holeRadius
	const endPad = Math.max(p.linkWidth * 0.5, holeRadius + 3)
	const body = box({
		radius: v3(length / 2 + endPad, p.linkThickness / 2, p.linkWidth / 2),
		center: v3(length / 2, 0, 0),
	})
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
	return body.holes(specs)
}

function buildBase(p: BaseParams, g: ReturnType<typeof baseGeometry>): Computed<AMesh> {
	const flange = cylinder({
		radius: p.baseDiameter / 2,
		height: g.flangeHeight,
		center: v3(0, 0, g.flangeHeight / 2),
		segments: 64,
	})
	const earHeight = g.earTop - g.earBottom
	const earCenterZ = (g.earTop + g.earBottom) / 2
	const ears = [-1, 1].map((sy) => {
		const y = sy * g.earHalfY
		return box({
			radius: v3(g.earWidth / 2, g.earThickness / 2, earHeight / 2),
			center: v3(0, y, earCenterZ),
		}).holes([
			{
				origin: v3(0, y - g.earThickness / 2, g.shoulderZ),
				z: v3(0, 1, 0),
				diameter: g.holeDiameter,
				through: true,
				segments: 32,
			},
		])
	})
	return union(flange, ...ears)
}

function buildPin(diameter: number, length: number): Computed<AMesh> {
	return cylinder({
		radius: diameter / 2,
		height: length,
		center: v3(0, 0, 0),
		segments: 32,
	})
}

interface ArmModels {
	p: Params
	g: ReturnType<typeof armGeometry>
	base: Computed<AMesh>
	link1: Computed<AMesh>
	link2: Computed<AMesh>
	basePin: Computed<AMesh>
	elbowPin: Computed<AMesh>
	tipPin: Computed<AMesh>
	obstacle: Computed<AMesh>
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

function buildModels(p: Params): ArmModels {
	const g = armGeometry(p)
	const lengths = pinLengths(p, g)
	return {
		p,
		g,
		base: buildBase(p, g),
		link1: buildLink(p.upperLength, p),
		link2: buildLink(p.lowerLength, p),
		basePin: buildPin(g.mating.pinDiameter, lengths.shoulderLength),
		elbowPin: buildPin(g.mating.pinDiameter, lengths.elbowLength),
		tipPin: buildPin(g.mating.pinDiameter, lengths.tipLength),
		obstacle: box({
			radius: v3(5, 5, 5),
			center: obstacleCentre(p),
		}),
	}
}

interface ArmMember {
	id: string
	name: string
	role: 'printable' | 'preview'
	geometry: Computed<AMesh>
	assemblyTransform: FrameOptions
	printTransform: FrameOptions
}

function armMembers(models: ArmModels): ArmMember[] {
	const { p, g } = models
	const lengths = pinLengths(p, g)
	const f1 = linkFrameOptions(g.shoulder, g.shoulderRad)
	const f2 = linkFrameOptions(v3(g.elbow.x, g.link2Y, g.elbow.z), g.totalRad)
	const shoulderTransform: FrameOptions = {
		origin: v3(g.shoulder.x, 0, g.shoulder.z),
		z: v3(0, 1, 0),
		xHint: v3(1, 0, 0),
	}
	const elbowTransform: FrameOptions = {
		origin: v3(g.elbow.x, lengths.elbowCenterY, g.elbow.z),
		z: v3(0, 1, 0),
		xHint: v3(1, 0, 0),
	}
	const tipTransform: FrameOptions = {
		origin: v3(g.tip.x, g.link2Y, g.tip.z),
		z: v3(0, 1, 0),
		xHint: v3(1, 0, 0),
	}
	return [
		{
			id: 'base',
			name: 'Arm base',
			role: 'printable',
			geometry: models.base,
			assemblyTransform: {},
			printTransform: {},
		},
		{
			id: 'link1',
			name: 'Arm lower link',
			role: 'printable',
			geometry: models.link1,
			assemblyTransform: f1,
			printTransform: { origin: v3(80, 0, 0) },
		},
		{
			id: 'link2',
			name: 'Arm upper link',
			role: 'printable',
			geometry: models.link2,
			assemblyTransform: f2,
			printTransform: { origin: v3(80, 30, 0) },
		},
		{
			id: 'base-pin',
			name: 'Shoulder pin',
			role: 'printable',
			geometry: models.basePin,
			assemblyTransform: shoulderTransform,
			printTransform: { origin: v3(0, 60, 0) },
		},
		{
			id: 'elbow-pin',
			name: 'Elbow pin',
			role: 'printable',
			geometry: models.elbowPin,
			assemblyTransform: elbowTransform,
			printTransform: { origin: v3(20, 60, 0) },
		},
		{
			id: 'tip-pin',
			name: 'Tip pin',
			role: 'printable',
			geometry: models.tipPin,
			assemblyTransform: tipTransform,
			printTransform: { origin: v3(40, 60, 0) },
		},
		...(p.obstruction
			? [
					{
						id: 'obstacle',
						name: 'Preview obstruction',
						role: 'preview' as const,
						geometry: models.obstacle,
						assemblyTransform: {},
						printTransform: {},
					},
				]
			: []),
	]
}

function buildArm(p: Params): Computed<AMesh> {
	const models = buildModels(p)
	const members = armMembers(models)
	const assembly = combine(
		...members.map((member) => frame(member.assemblyTransform).place(member.geometry))
	)
	if (!p.obstruction) return assembly
	return inspect([assembly, models.link2, models.obstacle], ([, link2, obstacle]) => {
		const g = models.g
		// Elbow joint travel 0..elbowRad with the shoulder held at its configured
		// angle: the upper link starts at the shoulder-frame orientation and
		// rotates about the actual elbow pivot.
		const moving = frameBase(linkFrameOptions(g.elbow, g.shoulderRad)).place(link2!)
		const report = checkAssemblyPath({
			moving: { id: 'upper-link', mesh: moving },
			obstacles: [{ id: 'deliberate-obstacle', mesh: obstacle! }],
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
		info(
			assemblyPathMessage(
				'arm path check',
				report,
				`elbow joint 0..${p.elbow}° about pivot [${g.elbow.x.toFixed(2)}, ${g.elbow.z.toFixed(2)}], `
			),
			{
				check: 'assembly-path',
				label: 'arm',
				path: {
					kind: 'rotate',
					fromAngleDeg: 0,
					toAngleDeg: p.elbow,
					originXMm: g.elbow.x,
					originZMm: g.elbow.z,
				},
				report,
			}
		)
	})
}

export async function multipart({
	/** Shoulder angle */ shoulder = 30 as Decimal<-60, 60>,
	/** Elbow angle */ elbow = 60 as Decimal<-120, 120>,
	/** Upper link length */ upperLength = 60 as Decimal<35, 100>,
	/** Lower link length */ lowerLength = 50 as Decimal<30, 90>,
	/** Link width */ linkWidth = 16 as Decimal<10, 30>,
	/** Link thickness */ linkThickness = 8 as Decimal<5, 16>,
	/** Pin diameter */ pinDiameter = 6 as Decimal<3, 8>,
	/** Pin play */ play = 0.2 as Decimal<0.1, 0.6>,
	/** Base diameter */ baseDiameter = 50 as Decimal<35, 80>,
	/** Obstruction */ obstruction = false as boolean,
} = {}) {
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
	const models = buildModels(p)
	const printable = armMembers(models).filter((member) => member.role === 'printable')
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
	/** Shoulder angle */ shoulder = 30 as Decimal<-60, 60>,
	/** Elbow angle */ elbow = 60 as Decimal<-120, 120>,
	/** Upper link length */ upperLength = 60 as Decimal<35, 100>,
	/** Lower link length */ lowerLength = 50 as Decimal<30, 90>,
	/** Link width */ linkWidth = 16 as Decimal<10, 30>,
	/** Link thickness */ linkThickness = 8 as Decimal<5, 16>,
	/** Pin diameter */ pinDiameter = 6 as Decimal<3, 8>,
	/** Pin play */ play = 0.2 as Decimal<0.1, 0.6>,
	/** Base diameter */ baseDiameter = 50 as Decimal<35, 80>,
	/** Obstruction */ obstruction = false as boolean,
} = {}): Computed<AMesh> {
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

export function obstructed({
	/** Shoulder angle */ shoulder = 30 as Decimal<-60, 60>,
	/** Elbow angle */ elbow = 60 as Decimal<-120, 120>,
	/** Upper link length */ upperLength = 60 as Decimal<35, 100>,
	/** Lower link length */ lowerLength = 50 as Decimal<30, 90>,
	/** Link width */ linkWidth = 16 as Decimal<10, 30>,
	/** Link thickness */ linkThickness = 8 as Decimal<5, 16>,
	/** Pin diameter */ pinDiameter = 6 as Decimal<3, 8>,
	/** Pin play */ play = 0.2 as Decimal<0.1, 0.6>,
	/** Base diameter */ baseDiameter = 50 as Decimal<35, 80>,
} = {}): Computed<AMesh> {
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

export function base({
	/** Link width */ linkWidth = 16 as Decimal<10, 30>,
	/** Link thickness */ linkThickness = 8 as Decimal<5, 16>,
	/** Pin diameter */ pinDiameter = 6 as Decimal<3, 8>,
	/** Pin play */ play = 0.2 as Decimal<0.1, 0.6>,
	/** Base diameter */ baseDiameter = 50 as Decimal<35, 80>,
} = {}): Computed<AMesh> {
	const p: BaseParams = { linkWidth, linkThickness, pinDiameter, play, baseDiameter }
	return buildBase(p, baseGeometry(p))
}

export function link1({
	/** Upper link length */ upperLength = 60 as Decimal<35, 100>,
	/** Link width */ linkWidth = 16 as Decimal<10, 30>,
	/** Link thickness */ linkThickness = 8 as Decimal<5, 16>,
	/** Pin diameter */ pinDiameter = 6 as Decimal<3, 8>,
	/** Pin play */ play = 0.2 as Decimal<0.1, 0.6>,
} = {}): Computed<AMesh> {
	const p: LinkParams = { linkWidth, linkThickness, pinDiameter, play }
	return buildLink(upperLength, p)
}

export function link2({
	/** Lower link length */ lowerLength = 50 as Decimal<30, 90>,
	/** Link width */ linkWidth = 16 as Decimal<10, 30>,
	/** Link thickness */ linkThickness = 8 as Decimal<5, 16>,
	/** Pin diameter */ pinDiameter = 6 as Decimal<3, 8>,
	/** Pin play */ play = 0.2 as Decimal<0.1, 0.6>,
} = {}): Computed<AMesh> {
	const p: LinkParams = { linkWidth, linkThickness, pinDiameter, play }
	return buildLink(lowerLength, p)
}

export const lowerLink = link1
export const upperLink = link2

export function pin({
	/** Pin diameter */ pinDiameter = 6 as Decimal<3, 8>,
	/** Link thickness */ linkThickness = 8 as Decimal<5, 16>,
} = {}): Computed<AMesh> {
	return buildPin(pinDiameter, linkThickness + 1)
}
export const basePin = pin
export const elbowPin = pin
export const tipPin = pin

export function obstacle({
	/** Shoulder angle */ shoulder = 30 as Decimal<-60, 60>,
	/** Elbow angle */ elbow = 60 as Decimal<-120, 120>,
	/** Upper link length */ upperLength = 60 as Decimal<35, 100>,
	/** Lower link length */ lowerLength = 50 as Decimal<30, 90>,
} = {}): Computed<AMesh> {
	const p: JointParams = { shoulder, elbow, upperLength, lowerLength }
	return box({
		radius: v3(5, 5, 5),
		center: obstacleCentre(p),
	})
}
