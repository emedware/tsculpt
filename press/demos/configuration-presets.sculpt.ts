/**
 * Load `presets.yaml` in **Presets**, lock **Clearance** and apply `pla`. The material
 * density changes while the clearance stays fixed. The viewer lists the skipped setting
 * above the controls.
 */
import { type Decimal, box, libraryParameterDescriptor, union, v3 } from 'tsculpt'

export const libraryParameters = libraryParameterDescriptor('gear-lib', {
	'Tooth count': { default: 12, type: 'Integer', args: [1, 100] },
})

export function pin({
	Clearance: clearance = 0.2 as Decimal<0, 1>,
	'Material density': density = 1.2 as Decimal<0.5, 5>,
	'Part size': size = 20 as Decimal<8, 40>,
} = {}) {
	const half = size / 2 + clearance
	// Height scales with density so each material preset visibly differs.
	return box({ radius: v3(half, half, (size * density) / 2) })
}

export function socket({
	Clearance: clearance = 0.2 as Decimal<0, 1>,
	'Material density': density = 1.2 as Decimal<0.5, 5>,
	'Part size': size = 20 as Decimal<8, 40>,
} = {}) {
	const half = size / 2 + clearance
	// Offset along x; height scales with density like the pin.
	return box({
		radius: v3(half, half, (size * density) / 2),
		center: v3(size + clearance * 2, 0, 0),
	})
}

export default function assembly({
	Clearance: clearance = 0.2 as Decimal<0, 1>,
	'Material density': density = 1.2 as Decimal<0.5, 5>,
	'Part size': size = 20 as Decimal<8, 40>,
} = {}) {
	const values = { Clearance: clearance, 'Material density': density, 'Part size': size }
	return union(pin(values), socket(values))
}
