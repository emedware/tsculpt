import { type Computed, computedClass } from './computed'
import { LocalFrameBase } from './local-coordinate-frames'
import { ContourBase } from './types/contour'
import { MeshBase } from './types/mesh'

export const Contour = computedClass(ContourBase, { name: 'Contour', previewEligible: true })
export type ContourType = Computed<ContourBase>

export const Mesh = computedClass(MeshBase, { name: 'Mesh', previewEligible: true })
export type MeshType = Computed<MeshBase>

export const LocalFrame = computedClass(LocalFrameBase, {
	name: 'LocalFrame',
	previewEligible: true,
})
export type LocalFrameType = Computed<LocalFrameBase>
