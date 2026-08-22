/// <reference types="vite/client" />

declare module 'virtual:di-registrations' {
	const _: undefined
	export default _
}

declare module 'virtual:sculpt-modules' {
	export const modules: Record<string, () => Promise<unknown>>
}

declare module '*/vite.worker?worker' {
	const worker: { new (): Worker }
	export default worker
}
