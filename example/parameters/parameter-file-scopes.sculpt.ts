import { type Decimal, box, libraryParameterDescriptor, v3 } from 'tsculpt'

// Parameter-files viewer scope fixture (add-parameter-files): one model
// parameter pair, the default generation bucket and a declared library
// bucket exercise full/model/generation/libraries save and load in the viewer.
export const libraryParameters = libraryParameterDescriptor('gear-lib', {
	'Tooth count': { default: 12, type: 'Integer', args: [1, 100] },
})

export default function block({
	'Rod diameter': diameter = 18 as Decimal<10, 30>,
	'Show block': show = false as boolean,
} = {}) {
	return box({ radius: v3(diameter / 2, diameter / 2, show ? 50 : 5) })
}
