import { cpSync, existsSync, readdirSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { Command } from 'commander'

export const skillsCommand = new Command('skills').description('Manage tsculpt agent skills')

skillsCommand
	.command('install')
	.description('Copy bundled skills into the current project')
	.option('-d, --dir <directory>', 'skills directory', '.agents/skills')
	.option('--force', 'overwrite existing bundled files')
	.action(({ dir, force }) => {
		const source = resolve(__dirname, '../../skills')
		const names = readdirSync(source).filter(
			(name) => name.startsWith('tsculpt-') && existsSync(join(source, name, 'SKILL.md'))
		)
		if (!names.length) skillsCommand.error('No bundled tsculpt skills found')
		for (const name of names) {
			const target = join(dir, name)
			if (existsSync(target) && !force) {
				console.log(`Skipped ${target} (use --force to update)`)
				continue
			}
			cpSync(join(source, name), target, { recursive: true })
			console.log(`Installed ${target}`)
		}
	})
