#!/usr/bin/env node
import { Command } from 'commander'
import { compileCommand } from './commands/compile'
import { devCommand } from './commands/dev'

// Re-export the public core surface so this bundle can serve as the
// `tsculpt` entry for compiled sculpt files (see compiler.ts): one module
// instance — one DI registry, one set of mesh classes — for CLI and sculpt.
export * from '../core'

const program = new Command()

program.name('tsculpt').description('CLI tool for tsculpt 3D mesh generation').version('0.0.0')

program.addCommand(compileCommand)
program.addCommand(devCommand)

// Only run as a CLI when executed directly, not when imported as the
// `tsculpt` library entry by a compiled sculpt file. Direct execution is
// either this bundle itself (require.main === module), the shipped
// wrapper script that requires it (dist/cli/index.cjs), or a tsx/ESM
// source run (argv[1] is this file).
const argv1 = process.argv[1] ?? ''
const isMain =
	(typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) ||
	/(?:^|[/\\])cli[/\\]index(?:\.bundle)?\.cjs$/.test(argv1) ||
	import.meta.url === `file://${argv1}`
if (isMain) program.parse()
