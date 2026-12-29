import { type Decimal, box, union, v3 } from 'tsculpt'

// Configuration-presets demo (add-configuration-presets): 'Part size',
// 'Material density' and 'Clearance' are shared labels, so one preset
// document (presets.yaml beside this file) can drive both exports. The
// document defines a `base` preset plus size presets (small/large) and
// material presets (pla/abs/petg) that inherit from it, and two batch axes:
//
//   tsculpt compile example/parameters/presets.sculpt.ts \
//     --presets-file example/parameters/presets.yaml \
//     --preset pla --lock 'model:Clearance' -e pin -o pin.stl
//
//   # 2 sizes x 3 materials x 2 exports = 12 outputs + manifest.json:
//   tsculpt compile example/parameters/presets.sculpt.ts \
//     --presets-file example/parameters/presets.yaml \
//     --batch --out-dir out-presets
//
// In the viewer, load presets.yaml from the Presets… button, lock Clearance
// with its Lock button, then Apply `pla`: the density changes while the
// locked clearance stays, and the skip is listed above the parameter list.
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
