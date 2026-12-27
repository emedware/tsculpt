const asserted = true

type Ctor = new (...args: any[]) => any
type IntegrityCheck<T extends Ctor> = Record<string, (this: InstanceType<T>) => unknown>
function isPromiseLike(value: unknown): value is PromiseLike<unknown> {
	return (
		(typeof value === 'object' || typeof value === 'function') &&
		value !== null &&
		'then' in value &&
		typeof (value as { then?: unknown }).then === 'function'
	)
}
export const assert = asserted
	? {
			equal(a: any, b: any, message?: string) {
				if (a !== b) {
					throw new Error(`Assertion failed: ${a} !== ${b} ${message ? `: ${message}` : ''}`)
				}
			},
			integrity<T extends Ctor>(rules: IntegrityCheck<T>) {
				return (Base: T) =>
					class extends Base {
						constructor(...args: any[]) {
							super(...args)
							// Integrity checks are synchronous and run as part of
							// construction so failures throw construction errors
							// instead of surfacing later as unhandled rejections.
							for (const [name, check] of Object.entries(rules)) {
								const checked: unknown = check.apply(this as InstanceType<T>)
								if (isPromiseLike(checked)) {
									// Avoid turning the abandoned promise into an
									// unhandled rejection before throwing.
									checked.then(undefined, () => {})
									throw new Error(`Integrity check must be synchronous: ${name}`)
								}
								if (checked !== true && checked !== undefined) {
									console.groupCollapsed('Integrity check failure:', name)
									console.log('this:', this)
									if (checked !== false) console.log('details:', checked)
									console.groupEnd()
									throw new Error(`Integrity check failed: ${name}`)
								}
							}
						}
					}
			},
		}
	: {
			equal() {},
			integrity() {
				return () => {}
			},
		}
