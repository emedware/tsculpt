/** Check that extrusion preserves the openings inside the letters. */
import { type Decimal, linearExtrude, textContour } from 'tsculpt'
import base64 from './font.mjs'

const font = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))

/** The two openings of B and the single opening of O should stay clear. */
export default function lettering({
	/** Em size */ size = 20 as Decimal<12, 32>,
	/** Depth */ depth = 3 as Decimal<1, 6>,
	/** Alignment */ align = 'center' as 'left' | 'center' | 'right',
} = {}) {
	return linearExtrude(textContour('BO', { font, size, align }), { height: depth })
}

/** Isolate the two smaller openings for inspection. */
export function letterB({ /** Depth */ depth = 3 as Decimal<1, 6> } = {}) {
	return linearExtrude(textContour('B', { font, size: 20, align: 'center' }), { height: depth })
}
