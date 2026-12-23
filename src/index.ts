// Main entry point for the tsculpt package
export * from './core'
// DI registration hook for hosts embedding tsculpt that want to register
// custom services. The bundled CLI keeps its own DI instance and rewrites
// sculpt imports to its bundle (see src/cli/compiler.ts), so it does not use
// this entry for registration.
export { register } from './core/ts/di'
