// Main entry point for the tsculpt package
export * from './core'
// DI registration entry point. The CLI registers the runtime algorithm
// backends into the instance loaded from this entry (which is a different
// module instance from the CLI bundle's own copy), so `register` must be
// reachable from here — esbuild only emits exports the entry declares.
export { register } from './core/ts/di'
