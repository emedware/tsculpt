import { describe, expect, it } from 'vitest'
import { Semaphore } from './semaphore'

describe('Semaphore', () => {
	it('hands a released permit directly to the queued caller in a three-call sequence', async () => {
		const semaphore = new Semaphore(1)
		const events: string[] = []
		let signalFirstStarted!: () => void
		const firstStarted = new Promise<void>((resolve) => {
			signalFirstStarted = resolve
		})
		let releaseFirst!: () => void
		const firstGate = new Promise<void>((resolve) => {
			releaseFirst = resolve
		})
		let signalSecondStarted!: () => void
		const secondStarted = new Promise<void>((resolve) => {
			signalSecondStarted = resolve
		})
		let releaseSecond!: () => void
		const secondGate = new Promise<void>((resolve) => {
			releaseSecond = resolve
		})

		const first = semaphore.execute(async () => {
			events.push('first:start')
			signalFirstStarted()
			await firstGate
			events.push('first:end')
		})
		const second = semaphore.execute(async () => {
			events.push('second:start')
			signalSecondStarted()
			await secondGate
			events.push('second:end')
		})
		const third = semaphore.execute(() => {
			events.push('third:start')
		})

		await firstStarted
		expect(events).toEqual(['first:start'])

		releaseFirst()
		await first
		await secondStarted
		expect(events).toEqual(['first:start', 'first:end', 'second:start'])

		releaseSecond()
		await second
		await third
		expect(events).toEqual([
			'first:start',
			'first:end',
			'second:start',
			'second:end',
			'third:start',
		])
	})
})
