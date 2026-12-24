import { relative } from 'node:path'
import { Command } from 'commander'
import { createProject } from '../init'
import { printInitResult } from './init'

export const createCommand = new Command('create')
	.description('Create and initialize a new tsculpt project')
	.argument('<directory>', 'directory to create')
	.option('--no-install', 'skip npm install')
	.option('--no-skills', 'skip installing bundled agent skills')
	.option('--skills-dir <directory>', 'skills directory', '.agents/skills')
	.option('--force', 'overwrite existing bundled skill files')
	.option('--dep <specifier>', 'tsculpt dependency specifier (default: ^<installed version>)')
	.action(async (directory, options) => {
		try {
			const result = await createProject(directory, {
				skipInstall: !options.install,
				skills: options.skills !== false,
				skillsDir: options.skillsDir,
				force: options.force,
				dependency: options.dep,
			})
			const relativeDir = relative(process.cwd(), result.directory)
			const cdTarget = relativeDir && !relativeDir.startsWith('..') ? relativeDir : result.directory
			printInitResult(result, [`cd ${cdTarget}`, ...result.nextSteps])
		} catch (error) {
			console.error('tsculpt create failed:', error instanceof Error ? error.message : error)
			process.exit(1)
		}
	})
