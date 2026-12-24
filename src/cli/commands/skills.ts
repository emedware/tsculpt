import { Command } from 'commander'
import { installBundledSkills } from '../skills'

export const skillsCommand = new Command('skills').description('Manage tsculpt agent skills')

skillsCommand
	.command('install')
	.description('Copy bundled skills into the current project')
	.option('-d, --dir <directory>', 'skills directory', '.agents/skills')
	.option('--force', 'overwrite existing bundled files')
	.action(({ dir, force }) => {
		try {
			for (const skill of installBundledSkills({ dir, force })) {
				if (skill.status === 'skipped') {
					console.log(`Skipped ${skill.target} (use --force to update)`)
				} else {
					console.log(`Installed ${skill.target}`)
				}
			}
		} catch (error) {
			skillsCommand.error(error instanceof Error ? error.message : String(error))
		}
	})
