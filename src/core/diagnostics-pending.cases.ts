import { expect } from 'vitest'
import { lift } from './computed/factories'
import { assert, type DiagnosticScope, errorDiagnostics, withDiagnostics } from './diagnostics'
import { box } from './geometries'
import { generation, withGlobals } from './globals'
import { v3 } from './types/builders'
import type { AMesh } from './types/mesh'

export async function checkPendingLifetime(kind: 'root throw' | 'child throw' | 'late child') {
	const previous = { ...generation }
	const failure = new Error(kind)
	const seen: number[] = []
	const start = (scope: DiagnosticScope) => {
		void lift(async (mesh: AMesh) => {
			await new Promise((resolve) => setTimeout(resolve, 0))
			seen.push(generation.maxEdgeLength)
			const read = () => generation.maxEdgeLength
			const overrides = { grain: 0.1 }
			seen.push(
				await (kind === 'root throw'
					? withGlobals(read, overrides)
					: scope.withGlobals(read, overrides))
			)
			assert(false, 'pending')
			return mesh
		})(box({ radius: v3(1, 1, 1) })).compute()
	}
	const fail = (scope: DiagnosticScope) => {
		start(scope)
		throw failure
	}
	const settings = { maxEdgeLength: 0.25 }
	const result = withDiagnostics((root) => {
		if (kind === 'root throw') return root.withGlobalsRoot(fail, settings)
		return root.withGlobalsRoot(
			async (entry) => {
				try {
					if (kind === 'child throw') return await entry.withGlobals(fail, settings)
					await entry.withGlobals(async (child) => {
						await Promise.resolve()
						start(child)
					}, settings)
				} finally {
					seen.push(generation.maxEdgeLength)
				}
			},
			{ maxEdgeLength: 2 }
		)
	})
	const diagnostics = await result.then(
		(outcome) => {
			expect(kind).toBe('late child')
			return outcome.diagnostics
		},
		(error) => {
			expect(error).toBe(failure)
			return errorDiagnostics(error)
		}
	)
	expect(seen).toEqual(kind === 'root throw' ? [0.25, 0.25] : [0.25, 0.25, 2])
	expect(diagnostics.map((d) => d.message)).toEqual(['pending'])
	expect(generation).toEqual(previous)
	const clean = await withDiagnostics(() => assert(false, 'clean'))
	expect(clean.diagnostics.map((d) => d.message)).toEqual(['clean'])
}
