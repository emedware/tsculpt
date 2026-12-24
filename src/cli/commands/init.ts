import { Command } from 'commander'
import { type InitResult, initProject } from '../init'

export function printInitResult(result: InitResult, nextSteps?: string[]): void {
	for (const action of result.actions) {
		const detail = action.detail ? ` (${action.detail})` : ''
		console.log(`${action.status.padEnd(17)} ${action.item}${detail}`)
	}
	const steps = nextSteps ?? result.nextSteps
	if (steps.length) {
		console.log('\nNext steps:')
		for (const step of steps) console.log(`  ${step}`)
	}
}

export const initCommand = new Command('init')
	.description('Set up tsculpt in an existing npm package')
	.option('--no-install', 'skip npm install')
	.option('--no-skills', 'skip installing bundled agent skills')
	.option('--skills-dir <directory>', 'skills directory', '.agents/skills')
	.option('--force', 'overwrite existing bundled skill files')
	.option('--dep <specifier>', 'tsculpt dependency specifier (default: ^<installed version>)')
	.action(async (options) => {
		try {
			const result = await initProject({
				skipInstall: !options.install,
				skills: options.skills !== false,
				skillsDir: options.skillsDir,
				force: options.force,
				dependency: options.dep,
			})
			printInitResult(result)
		} catch (error) {
			console.error('tsculpt init failed:', error instanceof Error ? error.message : error)
			process.exit(1)
		}
	})
