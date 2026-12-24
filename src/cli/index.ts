#!/usr/bin/env node
import { pathToFileURL } from 'node:url'
import { Command } from 'commander'
import { compileCommand } from './commands/compile'
import { createCommand } from './commands/create'
import { devCommand } from './commands/dev'
import { initCommand } from './commands/init'
import { skillsCommand } from './commands/skills'
import { findTsculptPackage } from './package'

// Re-export the public core surface so this bundle can serve as the
// `tsculpt` entry for compiled sculpt files (see compiler.ts): one module
// instance — one DI registry, one set of mesh classes — for CLI and sculpt.
export * from '../core'

export const program = new Command()

program
	.name('tsculpt')
	.description('CLI tool for tsculpt 3D mesh generation')
	.version(findTsculptPackage().version ?? '0.0.0')

program.addCommand(createCommand)
program.addCommand(initCommand)
program.addCommand(compileCommand)
program.addCommand(devCommand)
program.addCommand(skillsCommand)

// The npm wrapper parses its own invocation (and handles symlinked bins).
// Importing the bundle from a sculpt file must never parse argv a second time.
const entryUrl = process.argv[1] ? pathToFileURL(process.argv[1]).href : undefined
if (
	(typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) ||
	(entryUrl !== undefined && import.meta.url === entryUrl)
)
	program.parse()
