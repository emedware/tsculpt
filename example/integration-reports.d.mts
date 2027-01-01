export interface PrintFeatureReportLike {
	profileName: string
	status: string
	profile: { minWallMm: number; minPinMm?: number; minEngraveMm?: number }
	counts: Partial<Record<string, number>>
	findings: readonly unknown[]
}

export interface DrainReportLike {
	status: string
	report: {
		measurements: { cavityCount: number; trappedCavityCount: number }
		verification: { connected: boolean }
		sourceRetained: boolean
	}
}

export interface MateReportLike {
	allowanceSource: string
	requestedClearancePerSideMm: number
	measuredClearancePerSideMm: number
	nominalBoreDiameterMm?: number
	allowanceDiagnostic?: string
}

export interface AssemblyPathReportLike {
	status: string
	minimumGapMm: number | null
	collisions: readonly { poseT: number; measuredGapMm: number }[]
}

export function printFeatureMessage(label: string, report: PrintFeatureReportLike): string
export function drainageMessage(label: string, drain: DrainReportLike): string
export function mateMessage(
	label: string,
	report: MateReportLike,
	options?: { bore?: boolean; fit?: string }
): string
export function assemblyPathMessage(
	label: string,
	report: AssemblyPathReportLike,
	detail?: string
): string
export function summaryMessage(label: string, values: Record<string, unknown>): string
