import { box, v3 } from 'tsculpt'
import { reader } from './box-provider.mjs'

export default function packagedBox({ /** Wall */ wall = 2 }) {
	return box({ radius: v3(reader.size / 2, reader.size / 2, wall) })
}
