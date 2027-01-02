/**
 * Viewer parameter-file scope fixture: model parameters, the built-in
 * generation globals, and a registered `gear-lib` module global.
 */
import { Decimal, box, registerGlobalParameters, v3 } from 'tsculpt'

export const gear = registerGlobalParameters(
	'gear-lib',
	{ toothCount: 12 },
	{
		fields: {
			toothCount: {
				default: 12,
				type: 'Integer',
				args: [1, 100],
				caption: 'Tooth count',
			},
		},
	}
)

export default function block({
	/** Rod diameter */
	rodDiameter = 18 as Decimal<10, 30>,
	/** Show block */
	showBlock = false as boolean,
}) {
	const radius = rodDiameter / 2 + gear.toothCount / 100
	return box({
		radius: v3(radius, radius, showBlock ? 10 : radius),
		center: v3(0, 0, radius),
	})
}
