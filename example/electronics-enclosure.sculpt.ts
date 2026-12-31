/**
 * ## Electronics enclosure
 *
 * Shared controls define the case, board keep-outs, mounting seats, button
 * clearance, ventilation, label, optional gasket and lid fastening. Fit,
 * compensation and validation limits come from the manufacturing descriptors;
 * mating fits, fastener seats, print joints and print-feature analysis supply
 * the resolved allowances and reports. Print coordinates stay separate from
 * assembly placements.
 */
import {
	type AMesh,
	ContourBase,
	type Decimal,
	type Integer,
	type ParametersConfig,
	MeshBase,
	box,
	cylinder,
	exportMultipart,
	frameBase,
	holesMesh,
	info,
	libraryParameterDescriptor,
	linearExtrude,
	readMultipart3mf,
	subtract,
	textContour,
	union,
	v2,
	v3,
} from 'tsculpt'
import {
	type FitKind,
	type ManufacturingCompensation,
	type ManufacturingFeatureClass,
	type ManufacturingOrientation,
	type MatingPairOptions,
	type MatingReport,
	analyzePrintFeatures,
	applyManufacturingCompensation,
	correctedHoleSizeMm,
	fastenerSeat,
	manufacturingParameters,
	manufacturingSelectionFromValues,
	matingOptionsFromSelection,
	matingPair,
	printJoint,
	resolveMatingAllowance,
} from 'tsculpt/manufacturing'
import { integrationCalibrationRecords } from './integration-calibrations.mjs'
import fontBase64 from './features/font.mjs'

type Fit = FitKind
type Fastening = 'insert' | 'snap'

const MANUFACTURING_LABELS = [
	'Printer',
	'Material',
	'Fit',
	'Input allowance per side',
	'Orientation',
	'Feature class',
	'Compensation enabled',
	'XY shrinkage',
	'Z shrinkage',
	'Hole correction per side',
	'First-layer relief',
	'Minimum wall',
	'Minimum feature size',
] as const

function manufacturingSubsetDescriptor() {
	const source = manufacturingParameters()
	const config: ParametersConfig = {}
	for (const label of MANUFACTURING_LABELS) {
		const key = `lib:tsculpt/manufacturing:${label}`
		const entry = source.config[key]
		if (entry) config[label] = entry
	}
	return libraryParameterDescriptor('tsculpt/manufacturing', config)
}

/** Only the manufacturing descriptor controls this example actually wires. */
export const libraryParameters = manufacturingSubsetDescriptor()

const FONT: Uint8Array = Uint8Array.from(atob(fontBase64), (c) => c.charCodeAt(0))

interface FitParams {
	printer: 'generic-fdm-220' | 'bambu-a1' | 'prusa-mk4'
	material: 'pla' | 'petg' | 'abs' | 'asa'
	fit: Fit
	orientation: ManufacturingOrientation
	featureClass: ManufacturingFeatureClass
	inputAllowance: number
}

interface CompensationParams {
	compensationEnabled: boolean
	xyShrinkage: number
	zShrinkage: number
	holeCorrection: number
	firstLayerRelief: number
}

interface Params extends FitParams, CompensationParams {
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
	minWall: number
	minFeatureSize: number
}

type BoardParams = Pick<Params, 'boardLength' | 'boardWidth' | 'wall'> & FitParams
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
> &
	FitParams &
	CompensationParams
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
	| 'minWall'
	| 'minFeatureSize'
> &
	FitParams &
	CompensationParams
type PcbParams = Pick<
	Params,
	'boardLength' | 'boardWidth' | 'boardThickness' | 'mountingHoleDiameter' | 'mountingInset'
>
type ButtonParams = Pick<
	Params,
	'boardLength' | 'boardWidth' | 'wall' | 'lidThickness' | 'buttonDiameter'
> &
	FitParams &
	CompensationParams
type GasketParams = Pick<Params, 'boardLength' | 'boardWidth' | 'wall' | 'gasketThickness'> &
	FitParams &
	CompensationParams

interface ManufacturingContext {
	selection: ReturnType<typeof manufacturingSelectionFromValues>
	records: ReturnType<typeof integrationCalibrationRecords>
	mating: MatingPairOptions
}

const contextCache = new Map<string, ManufacturingContext>()

/** Wire the manufacturing descriptor controls through one selection workflow. */
function manufacturingContext(
	p: FitParams & Partial<CompensationParams> & Partial<Pick<Params, 'minWall' | 'minFeatureSize'>>
): ManufacturingContext {
	const key = JSON.stringify([
		p.printer,
		p.material,
		p.fit,
		p.orientation,
		p.featureClass,
		p.inputAllowance,
		p.compensationEnabled,
		p.xyShrinkage,
		p.zShrinkage,
		p.holeCorrection,
		p.firstLayerRelief,
		p.minWall,
		p.minFeatureSize,
	])
	const cached = contextCache.get(key)
	if (cached) return cached
	const selection = manufacturingSelectionFromValues({
		'lib:tsculpt/manufacturing:Printer': p.printer,
		'lib:tsculpt/manufacturing:Material': p.material,
		'lib:tsculpt/manufacturing:Fit': p.fit,
		'lib:tsculpt/manufacturing:Input allowance per side': p.inputAllowance,
		'lib:tsculpt/manufacturing:Orientation': p.orientation,
		'lib:tsculpt/manufacturing:Feature class': p.featureClass,
		'lib:tsculpt/manufacturing:Compensation enabled': p.compensationEnabled,
		'lib:tsculpt/manufacturing:XY shrinkage': p.xyShrinkage,
		'lib:tsculpt/manufacturing:Z shrinkage': p.zShrinkage,
		'lib:tsculpt/manufacturing:Hole correction per side': p.holeCorrection,
		'lib:tsculpt/manufacturing:First-layer relief': p.firstLayerRelief,
		'lib:tsculpt/manufacturing:Minimum wall': p.minWall,
		'lib:tsculpt/manufacturing:Minimum feature size': p.minFeatureSize,
	})
	const records = integrationCalibrationRecords(selection)
	const mating = matingOptionsFromSelection(selection, records)
	const context = { selection, records, mating }
	contextCache.set(key, context)
	return context
}

function matingOptionsFor(p: Parameters<typeof manufacturingContext>[0]): MatingPairOptions {
	return manufacturingContext(p).mating
}

function compensationOf(p: Parameters<typeof manufacturingContext>[0]): ManufacturingCompensation {
	return manufacturingContext(p).selection.compensation
}

function compensatedPart(
	mesh: AMesh,
	p: Parameters<typeof manufacturingContext>[0]
): AMesh {
	const result = applyManufacturingCompensation(mesh, compensationOf(p), {
		diagnostics: 'silent',
	})
	if (result.report.applied)
		info`enclosure compensation: applied ${result.report.applied}, xy ${result.report.corrections.xyShrinkage}, z ${result.report.corrections.zShrinkage}, hole correction ${result.report.corrections.holeCorrectionPerSideMm} mm per side, first-layer relief ${result.report.corrections.firstLayerReliefMm} mm`
	return result.mesh as unknown as AMesh
}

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
	pinDiameter: number
	holeDiameter: number
	report: MatingReport
}

function buttonMating(p: { buttonDiameter: number } & FitParams): ButtonMating {
	const pair = matingPair(circleProfile(p.buttonDiameter, 32), {
		...matingOptionsFor(p),
		length: 1,
		wall: 1,
		femaleShare: 0.5,
	})
	return {
		pinDiameter: pair.report.nominalPinDiameterMm,
		holeDiameter: pair.report.nominalBoreDiameterMm,
		report: pair.report,
	}
}

function footprint(p: BoardParams) {
	const pair = matingPair(rectangleProfile(p.boardLength, p.boardWidth), {
		...matingOptionsFor(p),
		length: 1,
		wall: 1,
	})
	const ring = pair.femaleProfile[0]!.polygon.array
	const xs = ring.map((pt) => pt.x)
	const ys = ring.map((pt) => pt.y)
	const innerLength = Math.max(...xs) - Math.min(...xs)
	const innerWidth = Math.max(...ys) - Math.min(...ys)
	return {
		innerLength,
		innerWidth,
		outerLength: innerLength + 2 * p.wall,
		outerWidth: innerWidth + 2 * p.wall,
		report: pair.report,
	}
}

function baseGeometry(p: BaseParams) {
	const fp = footprint(p)
	const { innerLength, innerWidth, outerLength, outerWidth, report } = fp
	const standoff = Math.max(p.wall + 2, 5)
	const interiorHeight =
		standoff + p.boardThickness + p.componentHeight + report.requestedClearancePerSideMm
	const baseHeight = p.wall + interiorHeight
	const boardZ = p.wall + standoff
	const fitAllowance = Math.abs(report.requestedClearancePerSideMm)
	const bossDiameter = Math.min(
		p.mountingHoleDiameter + 2 * Math.max(1, p.wall * 0.5) + 2 * fitAllowance,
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
		fitReport: report,
	}
}

function lidGeometry(p: LidParams) {
	const fp = footprint(p)
	const { outerLength, outerWidth, report: fitReport } = fp
	const buttons = buttonMating(p)
	const holeDiameter = buttons.holeDiameter
	const mountX = p.boardLength / 2 - p.mountingInset
	const mountY = p.boardWidth / 2 - p.mountingInset
	const buttonRadius = buttons.pinDiameter / 2
	const buttonY = outerWidth / 2 - p.wall - Math.max(buttonRadius, holeDiameter / 2) - 0.5
	const buttonX = p.boardLength / 4
	const ventY = -p.boardWidth / 4
	const ventSpan = Math.max(0, outerLength - 2 * (p.wall + 1) - p.ventDiameter)
	return {
		outerLength,
		outerWidth,
		holeDiameter,
		mountX,
		mountY,
		buttonY,
		buttonX,
		buttonDiameter: buttons.pinDiameter,
		ventY,
		ventSpan,
		fitReport,
		buttonReport: buttons.report,
	}
}

function buttonGeometry(p: ButtonParams) {
	const { outerWidth } = footprint(p)
	const buttons = buttonMating(p)
	const buttonRadius = buttons.pinDiameter / 2
	const buttonY =
		outerWidth / 2 - p.wall - Math.max(buttonRadius, buttons.holeDiameter / 2) - 0.5
	const buttonX = p.boardLength / 4
	return { buttonY, buttonX, buttonDiameter: buttons.pinDiameter, buttonReport: buttons.report }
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
	report: ReturnType<typeof printJoint>['report']
}

const SNAP_WIDTH = 6
const SNAP_WALL_MIN = 1.2
const SNAP_CLEARANCE = 0.5
const SNAP_LEAD_IN = 0.5
const SNAP_WALL_MARGIN = 0.2

function snapClearance(p: FitParams) {
	return Math.max(0, resolveMatingAllowance(matingOptionsFor(p)).perSideMm)
}

function snapSocketWall(clearance: number) {
	return Math.max(SNAP_WALL_MIN, clearance + SNAP_LEAD_IN + SNAP_WALL_MARGIN)
}

function snapJointX(g: { outerLength: number }, clearance: number) {
	// Keep the prong outside the wall for the full wall range and keep the
	// socket bore clear of the wall as compensation/clearance grows.
	return g.outerLength / 2 + SNAP_WIDTH / 2 + Math.max(SNAP_CLEARANCE, clearance)
}

function snapJointOptions(p: FitParams & { wall: number }, clearance: number) {
	return {
		kind: 'snap' as const,
		...matingOptionsFor(p),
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
	const clearance = snapClearance(p)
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
			male: result.male as unknown as AMesh,
			female: result.female as unknown as AMesh,
			report: result.report,
		}
	})
}

function lidSnapJoints(p: LidParams, g: ReturnType<typeof lidGeometry>): SnapJoint[] {
	if (p.fastening !== 'snap') return []
	const clearance = snapClearance(p)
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
			male: result.male as unknown as AMesh,
			female: result.female as unknown as AMesh,
			report: result.report,
		}
	})
}

async function buildBase(p: BaseParams, g: ReturnType<typeof baseGeometry>): Promise<AMesh> {
	const outer = box({
		radius: v3(g.outerLength / 2, g.outerWidth / 2, g.baseHeight / 2),
		center: v3(0, 0, g.baseHeight / 2),
	})
	const shelled = outer.shell(p.wall)
	const opening = box({
		radius: v3(
			(g.outerLength - 2 * p.wall) / 2,
			(g.outerWidth - 2 * p.wall) / 2,
			g.baseHeight / 2
		),
		center: v3(0, 0, p.wall + g.baseHeight / 2),
	})
	let base = (await subtract(shelled, opening).compute()) as AMesh

	// Four board mounting seats use the public fastener-seat operation. The
	// seat extends from the board plane to the print bed so no insertion margin
	// is guessed locally.
	const seatHeight = g.boardZ
	const insertDepth = Math.max(1, Math.min(4, g.standoff * 0.6))
	// fastenerSeat applies the resolved mating allowance (which already includes
	// the descriptor hole correction) to the passed diameters, so size the raw
	// diameters to leave a positive seat wall inside the boss.
	const seatAllowance = Math.abs(g.fitReport.requestedClearancePerSideMm)
	const seatLimit = Math.max(0.5, g.bossDiameter - 1 - 2 * seatAllowance)
	const insertDiameter = Math.min(
		Math.min(g.bossDiameter - 1, p.mountingHoleDiameter + 1),
		seatLimit
	)
	const pilotDiameter = Math.max(
		0.5,
		Math.min(Math.max(1, p.mountingHoleDiameter * 0.6), insertDiameter - 0.5, seatLimit)
	)
	const boundedPilot = Math.min(pilotDiameter, insertDiameter - 0.5)
	const snapPilotDiameter = Math.max(
		0.5,
		Math.min(p.mountingHoleDiameter, g.bossDiameter - 1 - 2 * seatAllowance)
	)
	const seats: AMesh[] = []
	for (const sx of [-1, 1])
		for (const sy of [-1, 1]) {
			const frame = frameBase({
				origin: v3(sx * g.mountX, sy * g.mountY, g.boardZ),
				z: v3(0, 0, -1),
				xHint: v3(1, 0, 0),
			})
			const seat =
				p.fastening === 'insert'
					? fastenerSeat({
							...matingOptionsFor(p),
							kind: 'heat-set-insert',
							id: `board-seat-${sx}-${sy}`,
							frame,
							outerDiameter: g.bossDiameter,
							height: seatHeight,
							pilotDiameter: boundedPilot,
							pilotDepth: Math.max(0.5, insertDepth * 0.5),
							insertDiameter,
							insertDepth,
							minWall: 0.3,
							diagnostics: 'silent',
							segments: 24,
						})
					: fastenerSeat({
							...matingOptionsFor(p),
							kind: 'pilot',
							id: `board-seat-${sx}-${sy}`,
							frame,
							outerDiameter: g.bossDiameter,
							height: seatHeight,
							pilotDiameter: snapPilotDiameter,
							pilotDepth: Math.max(0.5, seatHeight - p.wall),
							minWall: 0.3,
							diagnostics: 'silent',
							segments: 24,
						})
			seats.push(seat.part as AMesh)
		}
	let built = (await union(base, ...seats).compute()) as AMesh
	const joints = baseSnapJoints(p, g)
	if (joints.length > 0) built = (await union(built, ...joints.map((j) => j.female)).compute()) as AMesh
	info`enclosure base: ${p.fastening} seats, footprint fit ${g.fitReport.allowanceSource} ${g.fitReport.requestedClearancePerSideMm.toFixed(3)} mm per side (${g.fitReport.measuredClearancePerSideMm.toFixed(3)} mm measured), ${joints.length} snap sockets`
	return compensatedPart(built, p)
}

async function buildLid(p: LidParams, g: ReturnType<typeof lidGeometry>): Promise<AMesh> {
	const lidBlock = box({
		radius: v3(g.outerLength / 2, g.outerWidth / 2, p.lidThickness / 2),
		center: v3(0, 0, p.lidThickness / 2),
	})
	const compensation = compensationOf(p)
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
			// Mating-fit calibration/coupon resolution already includes the
			// descriptor hole correction; apply it once here.
			diameter: g.holeDiameter,
			through: true,
			segments: 32,
		})
	if (p.fastening === 'insert') {
		for (const sx of [-1, 1])
			for (const sy of [-1, 1])
				holeSpecs.push({
					origin: v3(sx * g.mountX, sy * g.mountY, p.lidThickness),
					z: v3(0, 0, -1),
					diameter: correctedHoleSizeMm(
						Math.max(1.2, p.mountingHoleDiameter),
						compensation
					),
					through: true,
					segments: 24,
				})
	}
	for (let i = 0; i < p.ventCount; i++) {
		const x =
			p.ventCount === 1 ? 0 : -g.ventSpan / 2 + (i * g.ventSpan) / (p.ventCount - 1)
		holeSpecs.push({
			origin: v3(x, g.ventY, p.lidThickness),
			z: v3(0, 0, -1),
			diameter: correctedHoleSizeMm(p.ventDiameter, compensation),
			through: true,
			segments: 24,
		})
	}
	let lid = (await holesMesh(await lidBlock.compute(), holeSpecs)) as AMesh

	const safeLabel =
		[...p.label]
			.map((ch) => (ch === 'B' || ch === 'O' || ch === ' ' ? ch : 'O'))
			.join('')
			.trim() || 'BO'
	const labelSize = Math.min(p.lidThickness * 3.2, g.outerWidth * 0.28)
	const labelContour = await textContour(safeLabel, {
		font: FONT,
		size: labelSize,
		align: 'center',
	}).compute()
	const labelPrism = await linearExtrude(labelContour, {
		height: p.engraveDepth + p.lidThickness * 0.1,
	}).compute()
	const positioned = labelPrism.translate(
		v3(0, -labelSize * 0.35, p.lidThickness - p.engraveDepth)
	)
	lid = (await subtract(lid, positioned).compute()) as AMesh

	const joints = lidSnapJoints(p, g)
	if (joints.length > 0) {
		const tabs = (await Promise.all(
			joints.map(async (joint) =>
				(await box({
					radius: v3(2.5, 4, p.lidThickness / 2),
					center: v3(joint.side * (g.outerLength / 2 + 1.5), 0, p.lidThickness / 2),
				}).compute()) as AMesh
			)
		)) as AMesh[]
		lid = (await union(lid, ...tabs, ...joints.map((j) => j.male)).compute()) as AMesh
		const joint = joints[0]!
		const m = joint.report.measurements
		info`enclosure lid snap joints: ${joints.length} prongs, ${joint.report.accessibility}, stop gap ${m.stopGapMm.toFixed(3)} mm, socket depth ${m.socketDepthMm.toFixed(3)} mm, allowance ${joint.report.mating.requestedClearancePerSideMm.toFixed(3)} mm per side (${joint.report.mating.allowanceSource})`
	}
	lid = compensatedPart(lid, p)

	const context = manufacturingContext(p)
	const featureProfile = {
		name: 'manufacturing-descriptor',
		minWallMm: context.selection.validation.minWallMm,
		minPinMm: context.selection.validation.minFeatureSizeMm,
		minSlotMm: context.selection.validation.minFeatureSizeMm,
		minEmbossMm: context.selection.validation.minFeatureSizeMm,
		minEngraveMm: context.selection.validation.minFeatureSizeMm,
	}
	const featureReport = analyzePrintFeatures(lid, {
		profile: featureProfile,
		diagnostics: 'warn',
	})
	info`enclosure print features: profile ${featureReport.profileName}, status ${featureReport.status}, min wall ${featureReport.profile.minWallMm} mm, min feature ${featureReport.profile.minEngraveMm} mm, walls ${featureReport.counts.wall}, engraved ${featureReport.counts.engraved}, findings ${featureReport.findings.length}`
	const lidContext = manufacturingContext(p)
	info`enclosure lid fit: printer ${lidContext.selection.printer.id} (${lidContext.selection.printer.model}), material ${lidContext.selection.material.id}, orientation ${lidContext.selection.orientation}, feature ${lidContext.selection.featureClass}; button ${g.buttonReport.allowanceSource} ${g.buttonReport.requestedClearancePerSideMm.toFixed(3)} mm per side (${g.buttonReport.measuredClearancePerSideMm.toFixed(3)} mm measured), bore Ø${g.buttonReport.nominalBoreDiameterMm.toFixed(3)} mm`
	return lid
}

async function buildPcb(p: PcbParams): Promise<AMesh> {
	const board = await box({
		radius: v3(p.boardLength / 2, p.boardWidth / 2, p.boardThickness / 2),
		center: v3(0, 0, p.boardThickness / 2),
	}).compute()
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
	return (await holesMesh(board, specs)) as AMesh
}

async function buildButtons(p: ButtonParams, g: ReturnType<typeof buttonGeometry>): Promise<AMesh> {
	const length = p.lidThickness + 6
	const buttons: AMesh[] = []
	for (const sx of [-1, 1]) {
		const button = await cylinder({
			radius: g.buttonDiameter / 2,
			height: length,
			center: v3(sx * g.buttonX, g.buttonY, length / 2),
			segments: 32,
		}).compute()
		buttons.push(button)
	}
	const united = (await union(buttons[0]!, ...buttons.slice(1)).compute()) as AMesh
	return compensatedPart(united, p)
}

async function buildGasket(p: GasketParams): Promise<AMesh> {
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
	const plate = (await subtract(outer, inner).compute()) as AMesh
	return compensatedPart(plate, p)
}

interface Parts {
	base: AMesh
	lid: AMesh
	pcb: AMesh
	buttons: AMesh
	gasket: AMesh
	g: ReturnType<typeof geometry>
	p: Params
}

async function buildAll(p: Params): Promise<Parts> {
	const g = geometry(p)
	const [base, lid, pcb, buttons, gasket] = await Promise.all([
		buildBase(p, g),
		buildLid(p, g),
		buildPcb(p),
		buildButtons(p, g),
		buildGasket(p),
	])
	return { base, lid, pcb, buttons, gasket, g, p }
}

function placements(parts: Parts, exploded: number) {
	const { g, p } = parts
	const lift = exploded
	return [
		{
			id: 'base',
			name: 'Enclosure base',
			partId: 'base',
			assemblyTransform: frameBase({ origin: v3(0, 0, 0) }),
			printTransform: frameBase({ origin: v3(0, 0, 0) }),
		},
		...(p.gasket
			? [
					{
						id: 'gasket',
						name: 'Enclosure gasket',
						partId: 'gasket',
						assemblyTransform: frameBase({ origin: v3(0, 0, g.baseHeight + lift) }),
						printTransform: frameBase({ origin: v3(g.outerLength + 20, 0, 0) }),
					},
				]
			: []),
		{
			id: 'lid',
			name: 'Enclosure lid',
			partId: 'lid',
			assemblyTransform: frameBase({ origin: v3(0, 0, g.lidBottom + lift * 2) }),
			printTransform: frameBase({ origin: v3(0, g.outerWidth + 20, 0) }),
		},
		{
			id: 'buttons',
			name: 'Enclosure buttons',
			partId: 'buttons',
			assemblyTransform: frameBase({
				origin: v3(0, 0, g.lidBottom + p.lidThickness / 2 - 3 + lift * 2),
			}),
			printTransform: frameBase({ origin: v3(g.outerLength + 20, g.outerWidth + 20, 0) }),
		},
	]
}

function assembleParts(parts: Parts, exploded: number): AMesh {
	const { g, p } = parts
	const meshes: AMesh[] = []
	meshes.push(parts.base)
	if (p.gasket) meshes.push(parts.gasket.translate(v3(0, 0, g.baseHeight + exploded)))
	meshes.push(parts.lid.translate(v3(0, 0, g.lidBottom + exploded * 2)))
	meshes.push(parts.pcb.translate(v3(0, 0, g.boardZ + exploded)))
	meshes.push(
		parts.buttons.translate(
			v3(0, 0, g.lidBottom + p.lidThickness / 2 - 3 + exploded * 2)
		)
	)
	const vectors = meshes.flatMap((mesh) => mesh.vectors)
	const faces: [number, number, number][] = []
	let offset = 0
	for (const mesh of meshes) {
		for (const face of mesh.faces) faces.push([face[0] + offset, face[1] + offset, face[2] + offset])
		offset += mesh.vectors.length
	}
	return MeshBase.preservingTopology(faces, vectors) as unknown as AMesh
}

async function buildEnclosure(p: Params): Promise<AMesh> {
	const parts = await buildAll(p)
	const pls = placements(parts, p.exploded)
	const exported = exportMultipart({
		parts: [
			{ id: 'base', name: 'Enclosure base', mesh: parts.base },
			{ id: 'lid', name: 'Enclosure lid', mesh: parts.lid },
			{ id: 'buttons', name: 'Enclosure buttons', mesh: parts.buttons },
			...(p.gasket ? [{ id: 'gasket', name: 'Enclosure gasket', mesh: parts.gasket }] : []),
		],
		placements: pls,
		format: 'both',
	})
	const readback = readMultipart3mf(exported.package!)
	info`enclosure export: ${exported.manifest.definitions.length} printable definitions (PCB excluded), ${exported.manifest.placements.length} placements, units ${readback.units}, 3MF entries ${readback.entries.length}, separate files ${exported.partFiles.length}`
	const context = manufacturingContext(p)
	info`enclosure manufacturing: printer ${context.selection.printer.id} (${context.selection.printer.model}), material ${context.selection.material.id}, orientation ${context.selection.orientation}, feature ${context.selection.featureClass}, fit ${context.selection.fit}, compensation ${p.compensationEnabled ? 'on' : 'off'}`
	info`enclosure controls: fastening ${p.fastening}, button fit ${p.fit}, allowances ${p.inputAllowance === 0 ? 'calibrated fit' : 'explicit input'}, compensation ${p.compensationEnabled ? 'on' : 'off'}, vents ${p.ventCount}, gasket ${p.gasket ? 'on' : 'off'}, exploded ${p.exploded} mm`
	return assembleParts(parts, p.exploded)
}

export async function assembly({
	'Board length': boardLength = 60 as Decimal<40, 100>,
	'Board width': boardWidth = 40 as Decimal<25, 80>,
	'Board thickness': boardThickness = 1.6 as Decimal<0.8, 3>,
	'Wall thickness': wall = 2 as Decimal<1.2, 4>,
	'Lid thickness': lidThickness = 1.6 as Decimal<1, 3>,
	'Component height': componentHeight = 8 as Decimal<3, 20>,
	'Mounting hole diameter': mountingHoleDiameter = 3 as Decimal<2, 5>,
	'Mounting inset': mountingInset = 6 as Decimal<4, 12>,
	'Fastening': fastening = 'insert' as 'insert' | 'snap',
	'Button diameter': buttonDiameter = 8 as Decimal<3, 12>,
	'Vent count': ventCount = 5 as Integer<1, 8>,
	'Vent diameter': ventDiameter = 2.5 as Decimal<1.5, 4>,
	'Label': label = 'BO' as 'BO' | 'BB' | 'OO' | 'BOB' | 'OBO',
	'Gasket': gasket = true as boolean,
	'Gasket thickness': gasketThickness = 1.2 as Decimal<0.6, 2.5>,
	'Engrave depth': engraveDepth = 0.4 as Decimal<0.1, 0.8>,
	'Exploded': exploded = 0 as Decimal<0, 100>,
		'lib:tsculpt/manufacturing:Printer': printer = 'generic-fdm-220' as 'generic-fdm-220' | 'bambu-a1' | 'prusa-mk4',
	'lib:tsculpt/manufacturing:Material': material = 'pla' as 'pla' | 'petg' | 'abs' | 'asa',
	'lib:tsculpt/manufacturing:Orientation': orientation = 'vertical' as 'horizontal' | 'vertical',
	'lib:tsculpt/manufacturing:Feature class': featureClass = 'bore' as 'bore' | 'pin' | 'slot' | 'planar',
	'lib:tsculpt/manufacturing:Fit': fit = 'sliding' as 'press' | 'snug' | 'sliding' | 'loose',
	'lib:tsculpt/manufacturing:Input allowance per side': inputAllowance = 0 as Decimal<-2, 2>,
	'lib:tsculpt/manufacturing:Compensation enabled': compensationEnabled = false as boolean,
	'lib:tsculpt/manufacturing:XY shrinkage': xyShrinkage = 0.003 as Decimal<0, 0.1>,
	'lib:tsculpt/manufacturing:Z shrinkage': zShrinkage = 0.002 as Decimal<0, 0.1>,
	'lib:tsculpt/manufacturing:Hole correction per side': holeCorrection = 0 as Decimal<-2, 2>,
	'lib:tsculpt/manufacturing:First-layer relief': firstLayerRelief = 0 as Decimal<0, 2>,
	'lib:tsculpt/manufacturing:Minimum wall': minWall = 0.8 as Decimal<0, 50>,
	'lib:tsculpt/manufacturing:Minimum feature size': minFeatureSize = 0.4 as Decimal<0, 50>,
} = {}): Promise<AMesh> {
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
		printer,
		material,
		fit,
		orientation,
		featureClass,
		inputAllowance,
		buttonDiameter,
		ventCount,
		ventDiameter,
		label,
		gasket,
		gasketThickness,
		engraveDepth,
		exploded,
		compensationEnabled,
		xyShrinkage,
		zShrinkage,
		holeCorrection,
		firstLayerRelief,
		minWall,
		minFeatureSize,
	}
	return buildEnclosure(p)
}
export default assembly

export async function exploded({
	'Board length': boardLength = 60 as Decimal<40, 100>,
	'Board width': boardWidth = 40 as Decimal<25, 80>,
	'Board thickness': boardThickness = 1.6 as Decimal<0.8, 3>,
	'Wall thickness': wall = 2 as Decimal<1.2, 4>,
	'Lid thickness': lidThickness = 1.6 as Decimal<1, 3>,
	'Component height': componentHeight = 8 as Decimal<3, 20>,
	'Mounting hole diameter': mountingHoleDiameter = 3 as Decimal<2, 5>,
	'Mounting inset': mountingInset = 6 as Decimal<4, 12>,
	'Fastening': fastening = 'insert' as 'insert' | 'snap',
	'Button diameter': buttonDiameter = 8 as Decimal<3, 12>,
	'Vent count': ventCount = 5 as Integer<1, 8>,
	'Vent diameter': ventDiameter = 2.5 as Decimal<1.5, 4>,
	'Label': label = 'BO' as 'BO' | 'BB' | 'OO' | 'BOB' | 'OBO',
	'Gasket': gasket = true as boolean,
	'Gasket thickness': gasketThickness = 1.2 as Decimal<0.6, 2.5>,
	'Engrave depth': engraveDepth = 0.4 as Decimal<0.1, 0.8>,
		'lib:tsculpt/manufacturing:Printer': printer = 'generic-fdm-220' as 'generic-fdm-220' | 'bambu-a1' | 'prusa-mk4',
	'lib:tsculpt/manufacturing:Material': material = 'pla' as 'pla' | 'petg' | 'abs' | 'asa',
	'lib:tsculpt/manufacturing:Orientation': orientation = 'vertical' as 'horizontal' | 'vertical',
	'lib:tsculpt/manufacturing:Feature class': featureClass = 'bore' as 'bore' | 'pin' | 'slot' | 'planar',
	'lib:tsculpt/manufacturing:Fit': fit = 'sliding' as 'press' | 'snug' | 'sliding' | 'loose',
	'lib:tsculpt/manufacturing:Input allowance per side': inputAllowance = 0 as Decimal<-2, 2>,
	'lib:tsculpt/manufacturing:Compensation enabled': compensationEnabled = false as boolean,
	'lib:tsculpt/manufacturing:XY shrinkage': xyShrinkage = 0.003 as Decimal<0, 0.1>,
	'lib:tsculpt/manufacturing:Z shrinkage': zShrinkage = 0.002 as Decimal<0, 0.1>,
	'lib:tsculpt/manufacturing:Hole correction per side': holeCorrection = 0 as Decimal<-2, 2>,
	'lib:tsculpt/manufacturing:First-layer relief': firstLayerRelief = 0 as Decimal<0, 2>,
	'lib:tsculpt/manufacturing:Minimum wall': minWall = 0.8 as Decimal<0, 50>,
	'lib:tsculpt/manufacturing:Minimum feature size': minFeatureSize = 0.4 as Decimal<0, 50>,
} = {}): Promise<AMesh> {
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
		printer,
		material,
		fit,
		orientation,
		featureClass,
		inputAllowance,
		buttonDiameter,
		ventCount,
		ventDiameter,
		label,
		gasket,
		gasketThickness,
		engraveDepth,
		exploded: 25,
		compensationEnabled,
		xyShrinkage,
		zShrinkage,
		holeCorrection,
		firstLayerRelief,
		minWall,
		minFeatureSize,
	}
	return buildEnclosure(p)
}

export async function base({
	'Board length': boardLength = 60 as Decimal<40, 100>,
	'Board width': boardWidth = 40 as Decimal<25, 80>,
	'Board thickness': boardThickness = 1.6 as Decimal<0.8, 3>,
	'Wall thickness': wall = 2 as Decimal<1.2, 4>,
	'Component height': componentHeight = 8 as Decimal<3, 20>,
	'Mounting hole diameter': mountingHoleDiameter = 3 as Decimal<2, 5>,
	'Mounting inset': mountingInset = 6 as Decimal<4, 12>,
	'Fastening': fastening = 'insert' as 'insert' | 'snap',
		'lib:tsculpt/manufacturing:Printer': printer = 'generic-fdm-220' as 'generic-fdm-220' | 'bambu-a1' | 'prusa-mk4',
	'lib:tsculpt/manufacturing:Material': material = 'pla' as 'pla' | 'petg' | 'abs' | 'asa',
	'lib:tsculpt/manufacturing:Orientation': orientation = 'vertical' as 'horizontal' | 'vertical',
	'lib:tsculpt/manufacturing:Feature class': featureClass = 'bore' as 'bore' | 'pin' | 'slot' | 'planar',
	'lib:tsculpt/manufacturing:Fit': fit = 'sliding' as 'press' | 'snug' | 'sliding' | 'loose',
	'lib:tsculpt/manufacturing:Input allowance per side': inputAllowance = 0 as Decimal<-2, 2>,
	'lib:tsculpt/manufacturing:Compensation enabled': compensationEnabled = false as boolean,
	'lib:tsculpt/manufacturing:XY shrinkage': xyShrinkage = 0.003 as Decimal<0, 0.1>,
	'lib:tsculpt/manufacturing:Z shrinkage': zShrinkage = 0.002 as Decimal<0, 0.1>,
	'lib:tsculpt/manufacturing:Hole correction per side': holeCorrection = 0 as Decimal<-2, 2>,
	'lib:tsculpt/manufacturing:First-layer relief': firstLayerRelief = 0 as Decimal<0, 2>,
} = {}): Promise<AMesh> {
	const p: BaseParams = {
		boardLength,
		boardWidth,
		boardThickness,
		wall,
		componentHeight,
		mountingHoleDiameter,
		mountingInset,
		fastening,
		printer,
		material,
		fit,
		orientation,
		featureClass,
		inputAllowance,
		compensationEnabled,
		xyShrinkage,
		zShrinkage,
		holeCorrection,
		firstLayerRelief,
	}
	return buildBase(p, baseGeometry(p))
}

export async function lid({
	'Board length': boardLength = 60 as Decimal<40, 100>,
	'Board width': boardWidth = 40 as Decimal<25, 80>,
	'Wall thickness': wall = 2 as Decimal<1.2, 4>,
	'Lid thickness': lidThickness = 1.6 as Decimal<1, 3>,
	'Mounting hole diameter': mountingHoleDiameter = 3 as Decimal<2, 5>,
	'Mounting inset': mountingInset = 6 as Decimal<4, 12>,
	'Fastening': fastening = 'insert' as 'insert' | 'snap',
	'Button diameter': buttonDiameter = 8 as Decimal<3, 12>,
	'Vent count': ventCount = 5 as Integer<1, 8>,
	'Vent diameter': ventDiameter = 2.5 as Decimal<1.5, 4>,
	'Label': label = 'BO' as 'BO' | 'BB' | 'OO' | 'BOB' | 'OBO',
	'Engrave depth': engraveDepth = 0.4 as Decimal<0.1, 0.8>,
		'lib:tsculpt/manufacturing:Printer': printer = 'generic-fdm-220' as 'generic-fdm-220' | 'bambu-a1' | 'prusa-mk4',
	'lib:tsculpt/manufacturing:Material': material = 'pla' as 'pla' | 'petg' | 'abs' | 'asa',
	'lib:tsculpt/manufacturing:Orientation': orientation = 'vertical' as 'horizontal' | 'vertical',
	'lib:tsculpt/manufacturing:Feature class': featureClass = 'bore' as 'bore' | 'pin' | 'slot' | 'planar',
	'lib:tsculpt/manufacturing:Fit': fit = 'sliding' as 'press' | 'snug' | 'sliding' | 'loose',
	'lib:tsculpt/manufacturing:Input allowance per side': inputAllowance = 0 as Decimal<-2, 2>,
	'lib:tsculpt/manufacturing:Compensation enabled': compensationEnabled = false as boolean,
	'lib:tsculpt/manufacturing:XY shrinkage': xyShrinkage = 0.003 as Decimal<0, 0.1>,
	'lib:tsculpt/manufacturing:Z shrinkage': zShrinkage = 0.002 as Decimal<0, 0.1>,
	'lib:tsculpt/manufacturing:Hole correction per side': holeCorrection = 0 as Decimal<-2, 2>,
	'lib:tsculpt/manufacturing:First-layer relief': firstLayerRelief = 0 as Decimal<0, 2>,
	'lib:tsculpt/manufacturing:Minimum wall': minWall = 0.8 as Decimal<0, 50>,
	'lib:tsculpt/manufacturing:Minimum feature size': minFeatureSize = 0.4 as Decimal<0, 50>,
} = {}): Promise<AMesh> {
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
		printer,
		material,
		fit,
		orientation,
		featureClass,
		inputAllowance,
		compensationEnabled,
		xyShrinkage,
		zShrinkage,
		holeCorrection,
		firstLayerRelief,
		minWall,
		minFeatureSize,
	}
	return buildLid(p, lidGeometry(p))
}

export async function pcb({
	'Board length': boardLength = 60 as Decimal<40, 100>,
	'Board width': boardWidth = 40 as Decimal<25, 80>,
	'Board thickness': boardThickness = 1.6 as Decimal<0.8, 3>,
	'Mounting hole diameter': mountingHoleDiameter = 3 as Decimal<2, 5>,
	'Mounting inset': mountingInset = 6 as Decimal<4, 12>,
} = {}): Promise<AMesh> {
	const p: PcbParams = {
		boardLength,
		boardWidth,
		boardThickness,
		mountingHoleDiameter,
		mountingInset,
	}
	return buildPcb(p)
}

export async function buttons({
	'Board length': boardLength = 60 as Decimal<40, 100>,
	'Board width': boardWidth = 40 as Decimal<25, 80>,
	'Wall thickness': wall = 2 as Decimal<1.2, 4>,
	'Lid thickness': lidThickness = 1.6 as Decimal<1, 3>,
	'Button diameter': buttonDiameter = 8 as Decimal<3, 12>,
		'lib:tsculpt/manufacturing:Printer': printer = 'generic-fdm-220' as 'generic-fdm-220' | 'bambu-a1' | 'prusa-mk4',
	'lib:tsculpt/manufacturing:Material': material = 'pla' as 'pla' | 'petg' | 'abs' | 'asa',
	'lib:tsculpt/manufacturing:Orientation': orientation = 'vertical' as 'horizontal' | 'vertical',
	'lib:tsculpt/manufacturing:Feature class': featureClass = 'bore' as 'bore' | 'pin' | 'slot' | 'planar',
	'lib:tsculpt/manufacturing:Fit': fit = 'sliding' as 'press' | 'snug' | 'sliding' | 'loose',
	'lib:tsculpt/manufacturing:Input allowance per side': inputAllowance = 0 as Decimal<-2, 2>,
	'lib:tsculpt/manufacturing:Compensation enabled': compensationEnabled = false as boolean,
	'lib:tsculpt/manufacturing:XY shrinkage': xyShrinkage = 0.003 as Decimal<0, 0.1>,
	'lib:tsculpt/manufacturing:Z shrinkage': zShrinkage = 0.002 as Decimal<0, 0.1>,
	'lib:tsculpt/manufacturing:Hole correction per side': holeCorrection = 0 as Decimal<-2, 2>,
	'lib:tsculpt/manufacturing:First-layer relief': firstLayerRelief = 0 as Decimal<0, 2>,
} = {}): Promise<AMesh> {
	const p: ButtonParams = {
		boardLength,
		boardWidth,
		wall,
		lidThickness,
		buttonDiameter,
		printer,
		material,
		fit,
		orientation,
		featureClass,
		inputAllowance,
		compensationEnabled,
		xyShrinkage,
		zShrinkage,
		holeCorrection,
		firstLayerRelief,
	}
	return buildButtons(p, buttonGeometry(p))
}

export async function gasket({
	'Board length': boardLength = 60 as Decimal<40, 100>,
	'Board width': boardWidth = 40 as Decimal<25, 80>,
	'Wall thickness': wall = 2 as Decimal<1.2, 4>,
	'Gasket thickness': gasketThickness = 1.2 as Decimal<0.6, 2.5>,
		'lib:tsculpt/manufacturing:Printer': printer = 'generic-fdm-220' as 'generic-fdm-220' | 'bambu-a1' | 'prusa-mk4',
	'lib:tsculpt/manufacturing:Material': material = 'pla' as 'pla' | 'petg' | 'abs' | 'asa',
	'lib:tsculpt/manufacturing:Orientation': orientation = 'vertical' as 'horizontal' | 'vertical',
	'lib:tsculpt/manufacturing:Feature class': featureClass = 'bore' as 'bore' | 'pin' | 'slot' | 'planar',
	'lib:tsculpt/manufacturing:Fit': fit = 'sliding' as 'press' | 'snug' | 'sliding' | 'loose',
	'lib:tsculpt/manufacturing:Input allowance per side': inputAllowance = 0 as Decimal<-2, 2>,
	'lib:tsculpt/manufacturing:Compensation enabled': compensationEnabled = false as boolean,
	'lib:tsculpt/manufacturing:XY shrinkage': xyShrinkage = 0.003 as Decimal<0, 0.1>,
	'lib:tsculpt/manufacturing:Z shrinkage': zShrinkage = 0.002 as Decimal<0, 0.1>,
	'lib:tsculpt/manufacturing:Hole correction per side': holeCorrection = 0 as Decimal<-2, 2>,
	'lib:tsculpt/manufacturing:First-layer relief': firstLayerRelief = 0 as Decimal<0, 2>,
} = {}): Promise<AMesh> {
	const p: GasketParams = {
		boardLength,
		boardWidth,
		wall,
		gasketThickness,
		printer,
		material,
		fit,
		orientation,
		featureClass,
		inputAllowance,
		compensationEnabled,
		xyShrinkage,
		zShrinkage,
		holeCorrection,
		firstLayerRelief,
	}
	return buildGasket(p)
}
