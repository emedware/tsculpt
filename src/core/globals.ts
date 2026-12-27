import { MaybePromise } from './ts/async'
import { Semaphore } from './ts/semaphore'
import { ParametersConfig } from './types/parameters'
export type GenerationParameters = {
	/**
	 * The grain of the generated geometry.
	 * Curves are approximated by smallest straight lines bigger than this value.
	 * @default 0.5
	 */
	grain: number
	/**
	 * Maximum edge length for automatic sampling.
	 * Positive finite values cap consecutive sampled chords on automatically
	 * sampled curved constructors (primitives, contours and curves) and the
	 * distance between consecutive sampled path origins in adaptive extrusion
	 * sampling; they win over `minEdgeLength` when the two conflict. Flat
	 * interior edges of flat faces are outside this sampled-chord guarantee.
	 * 0 (or non-positive/non-finite) disables the control and preserves legacy
	 * grain sampling. Explicit per-constructor `segments` always win.
	 * @default 0
	 */
	maxEdgeLength: number
	/**
	 * Chordal deviation (sagitta) bound for tessellation.
	 * Positive finite values raise segment counts so straight segments stay
	 * within this distance of the curve/surface approximated; 0 (or
	 * non-positive/non-finite) disables the control.
	 * @default 0
	 */
	tolerance: number
	/**
	 * Maximum angle (radians) between adjacent facets/segments around a
	 * curved direction. Positive finite values raise segment counts;
	 * 0 (or non-positive/non-finite) disables the control.
	 * @default 0
	 */
	angleTolerance: number
	/**
	 * Minimum sampled edge length. Positive finite values cap segment counts
	 * so sampled edges are not shorter than this, down to each constructor's
	 * structural minimum; 0 (or non-positive/non-finite) disables the control.
	 * @default 0
	 */
	minEdgeLength: number
	[key: string]: any
}

export const globalsConfig: ParametersConfig = {
	grain: {
		default: 0.5,
		type: 'Exponential',
		args: [20],
	},
	tolerance: {
		default: 0,
		type: 'Decimal',
		args: [0, 1],
	},
	angleTolerance: {
		default: 0,
		type: 'Decimal',
		args: [0, 3.14],
	},
	maxEdgeLength: {
		default: 0,
		type: 'Decimal',
		args: [0, 100],
	},
	minEdgeLength: {
		default: 0,
		type: 'Decimal',
		args: [0, 100],
	},
}

export const defaultGlobals: GenerationParameters = {
	grain: 0.5,
	tolerance: 0,
	angleTolerance: 0,
	maxEdgeLength: 0,
	minEdgeLength: 0,
}
const generationTarget: GenerationParameters = { ...defaultGlobals }

/**
 * Scoped generation-read tracking (see computed/preview cache).
 *
 * Every active collector receives every read. Attributing only to the
 * innermost collector misattributes reads when concurrent async
 * computations interleave across awaits (a resumed computation's reads
 * would land on whichever sibling collector is currently on top, and its
 * own read set would miss them — a stale-reuse hazard). Recording on all
 * active collectors can only over-invalidate (a parent inherits its
 * children's reads, overlapping siblings share reads), never miss a read.
 * Collectors are removed by identity, so overlapping executions that
 * finish out of order cannot pop each other's collector. `withGlobals`
 * additionally serializes preview renders.
 */
const generationReadCollectors: Array<Map<string, unknown>> = []

export function trackGenerationReads<T>(
	fn: () => MaybePromise<T>
): Promise<{ value: T; reads: Map<string, unknown> }> {
	const reads = new Map<string, unknown>()
	generationReadCollectors.push(reads)
	const remove = () => {
		const index = generationReadCollectors.lastIndexOf(reads)
		if (index >= 0) generationReadCollectors.splice(index, 1)
	}
	let result: Promise<T>
	try {
		// Invoke synchronously so the synchronous segment of the computer
		// (where built-in operations read generation) is attributed to this
		// collector before any sibling computation starts.
		result = Promise.resolve(fn())
	} catch (error) {
		result = Promise.reject(error)
	}
	return result.then(
		(value) => {
			remove()
			return { value, reads }
		},
		(error: unknown) => {
			remove()
			throw error
		}
	)
}

/** True when any recorded read differs from the given (partial) parameters. */
export function generationReadsChanged(
	reads: ReadonlyMap<string, unknown>,
	parameters: Partial<GenerationParameters>
): boolean {
	const next: GenerationParameters = { ...defaultGlobals, ...parameters }
	for (const [key, value] of reads) {
		if (!Object.is(value, next[key])) return true
	}
	return false
}

/** True when the current generation values still match every recorded read. */
export function generationReadsMatchCurrent(reads: ReadonlyMap<string, unknown>): boolean {
	for (const [key, value] of reads) {
		if (!Object.is(value, generationTarget[key])) return false
	}
	return true
}

export const generation: GenerationParameters = new Proxy(generationTarget, {
	get(target, property, receiver) {
		if (typeof property === 'string') {
			for (const collector of generationReadCollectors) {
				collector.set(property, target[property])
			}
		}
		return Reflect.get(target, property, receiver)
	},
	has(target, property) {
		if (typeof property === 'string') {
			for (const collector of generationReadCollectors) {
				collector.set(property, target[property])
			}
		}
		return Reflect.has(target, property)
	},
})

const globalUsage = new Semaphore()
function replaceGlobals(next: Partial<GenerationParameters>) {
	for (const key of Object.keys(generationTarget)) delete generationTarget[key]
	Object.assign(generationTarget, next)
}
function useGlobals(usedGlobals: Partial<GenerationParameters>) {
	Object.assign(generationTarget, { ...defaultGlobals, ...generationTarget, ...usedGlobals })
}
export async function withGlobals<T>(
	fn: () => MaybePromise<T>,
	usedGlobals: Partial<GenerationParameters>
): Promise<T> {
	return globalUsage.execute(async () => {
		const previousGlobals = { ...generation }
		useGlobals(usedGlobals)
		try {
			return await fn()
		} finally {
			replaceGlobals(previousGlobals)
		}
	})
}
