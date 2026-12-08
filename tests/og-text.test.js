import { describe, it, expect, vi } from 'vitest'
import { html as toVdom } from 'satori-html'

vi.mock('$lib/services/loggerService', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }))

import { decodeText } from '../src/lib/server/og-generator'

const escape = value => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
const text = title => decodeText(toVdom(`<div>${escape(title)}</div>`)).props.children[0].props.children

describe('OG card text', () => {
	it.each([
		["TANUKI: Pon's Summer"],
		['Dungeons & Dragons'],
		['Say "hello" <b>'],
		['Literal &lt; stays literal']
	])('draws %s as written', title => {
		expect(text(title)).toBe(title)
	})
})
