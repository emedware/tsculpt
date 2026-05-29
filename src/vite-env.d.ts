/// <reference types="vite/client" />

declare module 'virtual:di-registrations' {
	const _: void
	export default _
}

declare module '*/vite.worker?worker' {
	const worker: { new (): Worker }
	export default worker
}
