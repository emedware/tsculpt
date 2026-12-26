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
	 * Maximum edge length for adaptive extrusion sampling.
	 * Positive finite values cap the distance between consecutive sampled path origins;
	 * 0 (or non-positive/non-finite) disables the control and preserves legacy grain sampling.
	 * @default 0
	 */
	maxEdgeLength: number
	[key: string]: any
}

export const globalsConfig: ParametersConfig = {
	grain: {
		default: 0.5,
		type: 'Exponential',
		args: [20],
	},
	maxEdgeLength: {
		default: 0,
		type: 'Decimal',
		args: [0, 100],
	},
}

export const defaultGlobals: GenerationParameters = {
	grain: 0.5,
	maxEdgeLength: 0,
}
export const generation: GenerationParameters = { ...defaultGlobals }

const globalUsage = new Semaphore()
function replaceGlobals(next: Partial<GenerationParameters>) {
	for (const key of Object.keys(generation)) delete generation[key]
	Object.assign(generation, next)
}
function useGlobals(usedGlobals: Partial<GenerationParameters>) {
	Object.assign(generation, { ...defaultGlobals, ...generation, ...usedGlobals })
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
