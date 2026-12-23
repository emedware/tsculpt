#!/usr/bin/env node
import { Command } from 'commander'
import { compileCommand } from './commands/compile'
import { devCommand } from './commands/dev'
import { skillsCommand } from './commands/skills'

// Re-export the public core surface so this bundle can serve as the
// `tsculpt` entry for compiled sculpt files (see compiler.ts): one module
// instance — one DI registry, one set of mesh classes — for CLI and sculpt.
export * from '../core'

export const program = new Command()

program.name('tsculpt').description('CLI tool for tsculpt 3D mesh generation').version('0.0.0')

program.addCommand(compileCommand)
program.addCommand(devCommand)
program.addCommand(skillsCommand)

// The npm wrapper handles symlinked bins. Importing the bundle from a sculpt
// file must never parse the arguments a second time.
if (
	(typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) ||
	import.meta.url === `file://${process.argv[1]}`
)
	program.parse()
