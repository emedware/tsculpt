/**
 * Viewer regression fixture: two module-global scopes both declare `width`,
 * and the first also has a derived read-only field. Controls must display
 * JSDoc captions, evaluate each module independently (no same-name value
 * bleed) and update derived values in the viewer.
 */
import { type Decimal, box, registerGlobalParameters, v3 } from 'tsculpt'

export const first = registerGlobalParameters(
	'pkg/first',
	{ width: 10, effectiveWidth: 0, tolerance: 0.5 },
	{
		fields: {
			width: {
				default: 10,
				type: 'Decimal',
				args: [1, 20],
				caption: 'First width',
			},
			effectiveWidth: {
				default: 0,
				type: 'Decimal',
				args: [0, 40],
				caption: 'Effective first',
				readOnly: true,
				derived: { expression: 'width * 2', dependsOn: ['width'] },
			},
			tolerance: {
				default: 0.5,
				type: 'Decimal',
				args: [0.1, 2],
				caption: 'My tolerance',
			},
		},
	}
)

export const second = registerGlobalParameters(
	'pkg/second',
	{ width: 30 },
	{
		fields: {
			width: {
				default: 30,
				type: 'Decimal',
				args: [1, 40],
				caption: 'Second width',
			},
		},
	}
)

export default function derivedGlobals({
	/** Rod diameter */
	rodDiameter = 18 as Decimal<10, 30>,
}) {
	return box({
		radius: v3(rodDiameter / 2, first.width / 2 + second.width / 20, first.tolerance),
	})
}
