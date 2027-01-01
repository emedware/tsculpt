/**
 * Load `presets.yaml` in **Presets**, lock **Clearance** and apply `pla`. The material
 * density changes while the clearance stays fixed. The viewer lists the skipped setting
 * above the controls.
 *
 * ```sh
 * tsculpt compile example/parameters/presets.sculpt.ts \
 *   --presets-file example/parameters/presets.yaml \
 *   --preset pla --lock 'model:clearance' -e pin -o pin.stl
 * # 2 sizes x 3 materials x 2 exports = 12 outputs + manifest.json:
 * tsculpt compile example/parameters/presets.sculpt.ts \
 *   --presets-file example/parameters/presets.yaml \
 *   --batch --out-dir out-presets
 * ```
 */
import { type Decimal, box, union, v3 } from 'tsculpt'

export function pin({
	/** Clearance */ clearance = 0.2 as Decimal<0, 1>,
	/** Material density */ materialDensity = 1.2 as Decimal<0.5, 5>,
	/** Part size */ partSize = 20 as Decimal<8, 40>,
}: { clearance?: number; materialDensity?: number; partSize?: number } = {}) {
	const half = partSize / 2 + clearance
	// Height scales with density so each material preset visibly differs.
	return box({ radius: v3(half, half, (partSize * materialDensity) / 2) })
}

export function socket({
	/** Clearance */ clearance = 0.2 as Decimal<0, 1>,
	/** Material density */ materialDensity = 1.2 as Decimal<0.5, 5>,
	/** Part size */ partSize = 20 as Decimal<8, 40>,
}: { clearance?: number; materialDensity?: number; partSize?: number } = {}) {
	const half = partSize / 2 + clearance
	// Offset along x; height scales with density like the pin.
	return box({
		radius: v3(half, half, (partSize * materialDensity) / 2),
		center: v3(partSize + clearance * 2, 0, 0),
	})
}

export default function assembly({
	/** Clearance */ clearance = 0.2 as Decimal<0, 1>,
	/** Material density */ materialDensity = 1.2 as Decimal<0.5, 5>,
	/** Part size */ partSize = 20 as Decimal<8, 40>,
}: { clearance?: number; materialDensity?: number; partSize?: number } = {}) {
	const values = { clearance, materialDensity, partSize }
	return union(pin(values), socket(values))
}
