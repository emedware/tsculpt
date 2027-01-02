import { registerGlobalParameters } from 'tsculpt'

/**
 * Packaged third-party provider fixture: JavaScript whose TypeScript type
 * assertions would be erased must carry the serializable descriptor.
 */
export const reader = registerGlobalParameters(
	'example/packaged-box',
	{ size: 20 },
	{
		fields: {
			size: {
				default: 20,
				type: 'Decimal',
				args: [5, 30],
				unit: 'mm',
				caption: 'Box size',
			},
		},
	}
)
