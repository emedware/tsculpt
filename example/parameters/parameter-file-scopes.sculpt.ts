/**
 * Try saving and loading model, generation and library settings separately, then compare
 * them with a full parameter file.
 */
import { type Decimal, box, libraryParameterDescriptor, v3 } from 'tsculpt'

export const libraryParameters = libraryParameterDescriptor('gear-lib', {
	'Tooth count': { default: 12, type: 'Integer', args: [1, 100] },
})

export default function block({
	/** Rod diameter */ rodDiameter = 18 as Decimal<10, 30>,
	/** Show block */ showBlock = false as boolean,
}: { rodDiameter?: number; showBlock?: boolean } = {}) {
	return box({ radius: v3(rodDiameter / 2, rodDiameter / 2, showBlock ? 50 : 5) })
}
