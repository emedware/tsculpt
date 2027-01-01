/**
 * Shared formatting for the integrated examples' manufacturing reports.
 *
 * Keeps report text out of model descriptions while the models retain the
 * public operations that produce the structured results. The helpers accept
 * plain report objects so they can be imported from the examples without
 * hiding manufacturing operations or fixture calibration in an adapter.
 */

export function printFeatureMessage(label, report) {
	const minFeature = report.profile.minEngraveMm ?? report.profile.minPinMm
	return `${label} print features: profile ${report.profileName}, status ${report.status}, min wall ${report.profile.minWallMm} mm${
		report.profile.minPinMm === undefined ? '' : `, min pin ${report.profile.minPinMm} mm`
	}${
		minFeature === undefined ? '' : `, min feature ${minFeature} mm`
	}, walls ${report.counts.wall ?? 0}, pins ${report.counts.pin ?? 0}, slots ${
		report.counts.slot ?? 0
	}, engraved ${report.counts.engraved ?? 0}, findings ${report.findings.length}`
}

export function drainageMessage(label, drain) {
	const { measurements, verification, sourceRetained } = drain.report
	return `${label} drainage: ${drain.status}, cavities ${measurements.cavityCount}, trapped ${measurements.trappedCavityCount}, connected ${verification.connected}, source retained ${sourceRetained}`
}

export function mateMessage(label, report, options = {}) {
	const fit = options.fit ? `${options.fit} ` : ''
	const bore = options.bore ? `, bore Ø${report.nominalBoreDiameterMm.toFixed(3)} mm` : ''
	const diagnostic = report.allowanceDiagnostic ? `, ${report.allowanceDiagnostic}` : ''
	return `${label}: ${fit}${report.allowanceSource} ${report.requestedClearancePerSideMm.toFixed(3)} mm per side (${report.measuredClearancePerSideMm.toFixed(3)} mm measured)${bore}${diagnostic}`
}

export function assemblyPathMessage(label, report, detail = '') {
	const first = report.collisions[0]
	return `${label}: ${detail}${report.status}, minimum gap ${
		report.minimumGapMm === null ? 'n/a' : report.minimumGapMm.toFixed(3)
	} mm, collisions ${report.collisions.length}${
		first
			? `, first pose t=${first.poseT.toFixed(3)} gap ${first.measuredGapMm.toFixed(3)} mm`
			: ''
	}`
}

export function summaryMessage(label, values) {
	const parts = Object.entries(values).map(([key, value]) => {
		if (typeof value === 'number')
			return `${key} ${Number.isInteger(value) ? value : value.toFixed(3)}`
		return `${key} ${String(value)}`
	})
	return `${label}: ${parts.join(', ')}`
}
