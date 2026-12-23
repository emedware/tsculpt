import type { AContour, AMesh, APolygon, AShape, Surface, Vector2, Vector3 } from '@tsculpt/types'
import { MaybePromise, Resolved, isPromiseLike, maybeAwait } from './async'
export interface AlgorithmsDef {
	union2(contour1: AContour, ...contours: AContour[]): AContour
	intersect2(contour1: AContour, ...contours: AContour[]): AContour
	subtract2(contour1: AContour, contour2: AContour): AContour
	hull2(contour1: AContour, ...contours: AContour[]): AContour
	offset2(contour: AContour, delta: number): AContour
	union3(mesh1: AMesh, ...meshes: AMesh[]): AMesh
	intersect3(mesh1: AMesh, ...meshes: AMesh[]): AMesh
	subtract3(mesh1: AMesh, mesh2: AMesh): AMesh
	hull3(mesh1: AMesh, ...meshes: AMesh[]): AMesh
	vectorIntersect(vA: [Vector2, Vector2], vB: [Vector2, Vector2], edge?: boolean): boolean
	inPolygon(point: Vector2, polygon: APolygon, edge?: boolean): boolean
	polygonIntersect(p1: APolygon, p2: APolygon, edge?: boolean): boolean
	distinctPolygons(polygons: APolygon[], edge?: boolean): boolean
	triangulate(shape: AShape, winding?: 'ccw' | 'cw'): Surface
	extrudeWasm(
		path: (t: number) => { o: Vector3; x: Vector3; y: Vector3 },
		contour: AContour | ((t: number) => any),
		samples: number,
		caps?: boolean
	): Promise<AMesh>
}
export type Algorithms = ServiceMethods<AlgorithmsDef>

type ServiceFunction = (...args: any[]) => MaybePromise<any>
type DIService = Record<string, ServiceFunction>
export type Service = MaybePromise<DIService> | (() => MaybePromise<DIService>)

const dependencies: Record<string, ServiceFunction> = {}
const forwarders: Record<string, any> = {}

export class DIError extends Error {
	constructor(message: string) {
		super(message)
		this.name = 'DIError'
	}
}
let registration: Promise<void> | 'none' | 'done' = 'none'
let rejectRegistration: ((reason?: unknown) => void) | undefined
/**
 * Register services; the first service providing a capability wins.
 *
 * Duplicate initialization is idempotent: calling `register()` again while
 * a registration is pending or complete is a no-op (the original winner
 * keeps serving) instead of throwing. Unrelated failures are not swallowed:
 * an invalid service on the *first* registration still raises `DIError`
 * and leaves the registry unregistered so a corrected retry can succeed.
 */
export function register(...services: Service[]) {
	if (registration !== 'none') return
	let resolve: (value: void | PromiseLike<void>) => void
	registration = new Promise<void>((r, reject) => {
		resolve = r
		rejectRegistration = reject
	})
	// Forwarders awaiting `registration` observe failures via that promise;
	// this branch only prevents an unhandled rejection when nobody is waiting yet.
	;(registration as Promise<void>).catch(() => {})
	// NOTE: `fail` must not throw when used as a promise rejection handler:
	// the resulting derived promise would be unhandled and crash the process,
	// and the registry reset must complete regardless.
	const resetAfterFailure = (error: unknown) => {
		registration = 'none'
		rejectRegistration?.(error)
		rejectRegistration = undefined
	}
	const fail = (error: unknown): never => {
		resetAfterFailure(error)
		throw error
	}
	try {
		services = services.map((service) => {
			const result = typeof service === 'function' ? service() : service
			// Handle any rejection right away: if a later factory throws before
			// maybeAwait attaches its own handlers, this promise would otherwise
			// surface as an unhandled rejection. The real error still propagates
			// through maybeAwait/fail below (or through the pending registration).
			if (isPromiseLike(result)) result.then(undefined, () => {})
			return result
		})
		const awaited = maybeAwait(services, (services) => {
			// Validate every service BEFORE committing any dependency: a failed
			// registration must leave no stale entries behind, or a corrected
			// retry would still lose to services from the failed attempt.
			for (const [i, service] of services.entries()) {
				if (typeof service !== 'object' || service === null)
					throw new DIError(`Service ${i} is not a service`)
			}
			const pending: Record<string, ServiceFunction> = Object.create(null)
			for (const service of services) {
				for (const [functionName, functionValue] of Object.entries(service))
					pending[functionName] ??= functionValue
			}
			Object.assign(dependencies, pending)
			resolve!()
			registration = 'done'
		})
		// Async failures (a rejected service promise) arrive via the returned
		// promise, not a sync throw: route them through the same cleanup so
		// the registry does not stay pending forever / 'No registration'.
		if (awaited && typeof (awaited as PromiseLike<unknown>).then === 'function') {
			;(awaited as PromiseLike<unknown>).then(undefined, resetAfterFailure)
		}
	} catch (error) {
		fail(error)
	}
}

function forwarderFunction(functionName: string) {
	return (...args: any[]) => {
		const forward = () => {
			if (!dependencies[functionName])
				throw new DIError(`Function ${String(functionName)} not found in service`)
			return dependencies[functionName](...args)
		}
		if (registration === 'none') throw new DIError('No registration done/pending')
		return registration === 'done' ? forward() : registration.then(forward)
	}
}
export type ServiceMethods<T> = {
	[K in keyof T as T[K] extends (...args: any[]) => MaybePromise<any> ? K : never]: T[K] extends (
		...args: infer A
	) => infer R
		? (...args: A) => MaybePromise<Resolved<R>>
		: never
}
export default function di() {
	return new Proxy(
		{},
		{
			get(_target, prop) {
				if (typeof prop !== 'string') return undefined
				forwarders[prop] ??= forwarderFunction(prop)
				return forwarders[prop]
			},
		}
	) as Algorithms
}
