declare module '*.stl' {
	import type { Mesh } from 'tsculpt'

	const mesh: Mesh
	export default mesh
}
