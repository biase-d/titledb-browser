import { describe, it, expect } from 'vitest'
import { ownGroupId } from '../src/lib/platform'

describe('ownGroupId', () => {
	it('keeps the group a title is filed under', () => {
		expect(ownGroupId('0100AC602974E800', '0100AC602974E000')).toBe('0100AC602974E000')
		expect(ownGroupId('040082B029A3A000', '040082B029A3A000')).toBe('040082B029A3A000')
	})

	it('puts a Switch 2 edition back in its own group when it was filed under the Switch game', () => {
		expect(ownGroupId('040082B029A3A000', '0100AC602974E000')).toBe('040082B029A3A000')
	})

	it('does the same the other way round', () => {
		expect(ownGroupId('0100AC602974E000', '040082B029A3A000')).toBe('0100AC602974E000')
	})

	it('falls back to the base ID when there is no group', () => {
		expect(ownGroupId('0100AC602974E800', null)).toBe('0100AC602974E000')
	})
})
