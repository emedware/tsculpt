import { type Decimal, box, v3 } from 'tsculpt'

// Stable asymmetric fixture for e2e mesh-export tests.
// Defaults: extent 10 (x) × 6 (y) × 14 (z), translated by (100, 200, 300)
// in tsculpt coordinates. After the exporter's Y/Z swap + winding reversal
// the downloaded file has centre (100, 300, 200) and sizes (10, 14, 6).
export default function scene({
	Width: width = 10 as Decimal<1, 100>,
	Height: height = 6 as Decimal<1, 100>,
	Depth: depth = 14 as Decimal<1, 100>,
} = {}) {
	return box({
		radius: v3(width / 2, height / 2, depth / 2),
		center: v3(100, 200, 300),
	})
}