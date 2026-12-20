import { describe, it, expect } from 'vitest'
import { escapeFormatting, parseRichText, stripFormatting } from './richText'
import type { RichNode } from './richText'

const t = (text: string): RichNode => ({ type: 'text', text })
const b = (...children: RichNode[]): RichNode => ({ type: 'bold', children })
const i = (...children: RichNode[]): RichNode => ({ type: 'italic', children })

describe('parseRichText', () => {
  it('returns a single text node for plain text', () => {
    expect(parseRichText('just words')).toEqual([t('just words')])
  })

  it('parses bold and italic spans', () => {
    expect(parseRichText('a **b** *c* d')).toEqual([t('a '), b(t('b')), t(' '), i(t('c')), t(' d')])
  })

  it('nests italic inside bold', () => {
    expect(parseRichText('**so *very* good**')).toEqual([b(t('so '), i(t('very')), t(' good'))])
  })

  it('lets italic wrap bold', () => {
    expect(parseRichText('*a **b** c*')).toEqual([i(t('a '), b(t('b')), t(' c'))])
  })

  it('reads a triple-star run as bold italic', () => {
    expect(parseRichText('***wow***')).toEqual([i(b(t('wow')))])
  })

  // Adjacent runs with no separator — what the editor writes when formatting
  // changes mid-word. Each must read back as exactly what was written.
  it.each([
    ['**a***b*', [b(t('a')), i(t('b'))]],
    ['*a***b**', [i(t('a')), b(t('b'))]],
    ['***a*b**', [b(i(t('a')), t('b'))]],
    ['**a*b***', [b(t('a'), i(t('b')))]],
    ['***a**b*', [i(b(t('a')), t('b'))]],
    ['*a**b***', [i(t('a'), b(t('b')))]],
    ['***a***b', [i(b(t('a'))), t('b')]],
  ])('reads %j unambiguously', (text, expected) => {
    expect(parseRichText(text)).toEqual(expected)
  })

  it.each([
    ['2 * 3 * 4'],
    ['* not italic *'],
    ['unclosed *marker'],
    ['**unclosed bold'],
    ['snake_case and @foo_bar_baz'],
    ['__double__ underscores'],
  ])('leaves %j literal', (text) => {
    expect(parseRichText(text)).toEqual([t(text)])
  })

  it('reads single underscores as italic', () => {
    expect(parseRichText('a _soft_ word')).toEqual([t('a '), i(t('soft')), t(' word')])
  })

  it('never pairs an underscore with a star', () => {
    expect(parseRichText('_a*')).toEqual([t('_a*')])
  })

  it('nests bold inside underscore italic', () => {
    expect(parseRichText('_so **very** good_')).toEqual([i(t('so '), b(t('very')), t(' good'))])
  })

  it('never lets emphasis cross a line break', () => {
    expect(parseRichText('across *lines\nnope*')).toEqual([t('across *lines\nnope*')])
  })

  it('formats each line independently', () => {
    expect(parseRichText('**a**\n*b*')).toEqual([b(t('a')), t('\n'), i(t('b'))])
  })

  it('treats escaped stars and backslashes as literal text', () => {
    expect(parseRichText('a\\*b\\* c\\\\')).toEqual([t('a*b* c\\')])
  })

  it('formats around escaped stars', () => {
    expect(parseRichText('**5\\*3**')).toEqual([b(t('5*3'))])
  })
})

describe('escapeFormatting', () => {
  it('escapes markers so they read back literally', () => {
    const raw = 'a*b*c \\ **d** _e_'
    expect(parseRichText(escapeFormatting(raw))).toEqual([t(raw)])
  })

  it('leaves underscores inside words unescaped', () => {
    expect(escapeFormatting('snake_case _x_')).toBe('snake_case \\_x\\_')
  })
})

describe('stripFormatting', () => {
  it('removes markers and keeps the text', () => {
    expect(stripFormatting('**Great** record, *loved* it')).toBe('Great record, loved it')
  })

  it('leaves unparsed asterisks alone', () => {
    expect(stripFormatting('2 * 3')).toBe('2 * 3')
  })

  it('unescapes escaped stars', () => {
    expect(stripFormatting('5\\*3')).toBe('5*3')
  })
})

describe('links', () => {
  const link = (text: string, href = text): RichNode => ({ type: 'url', text, href })

  it('parses bare URLs as links', () => {
    expect(parseRichText('listen: https://x.com/a now')).toEqual([
      t('listen: '),
      link('https://x.com/a'),
      t(' now'),
    ])
  })

  it('gives www links an https href', () => {
    expect(parseRichText('www.x.com')).toEqual([link('www.x.com', 'https://www.x.com')])
  })

  it('never reads formatting inside a URL', () => {
    expect(parseRichText('https://x.com/*a*/_b_ ok')).toEqual([link('https://x.com/*a*/_b'), t('_ ok')])
    expect(parseRichText('*a https://x.com/b*c d*')).toEqual([i(t('a '), link('https://x.com/b*c'), t(' d'))])
  })

  it('lets formatting wrap a URL', () => {
    expect(parseRichText('**https://x.com**')).toEqual([b(link('https://x.com'))])
    expect(parseRichText('_https://x.com_')).toEqual([i(link('https://x.com'))])
  })

  it('reads escaped markers inside older stored URLs back as the URL', () => {
    expect(parseRichText('https://x.com/\\_next/\\*')).toEqual([link('https://x.com/_next/'), t('*')])
  })

  it('keeps several links on a line in order', () => {
    expect(parseRichText('https://a.com *and* https://b.com')).toEqual([
      link('https://a.com'),
      t(' '),
      i(t('and')),
      t(' '),
      link('https://b.com'),
    ])
  })

  it('leaves stray private-use characters as text', () => {
    expect(parseRichText(' hi')).toEqual([t(' hi')])
  })

  it('does not escape markers inside URLs', () => {
    expect(escapeFormatting('*x* https://x.com/_a*b')).toBe('\\*x\\* https://x.com/_a*b')
  })

  it('strips to the URL text', () => {
    expect(stripFormatting('**see** https://x.com/*a*')).toBe('see https://x.com/*a*')
  })
})

describe('labelled links', () => {
  const link = (href: string, ...children: RichNode[]): RichNode => ({ type: 'link', href, children })

  it('parses [label](target), giving bare domains https', () => {
    expect(parseRichText('see [this](test.com) now')).toEqual([
      t('see '),
      link('https://test.com', t('this')),
      t(' now'),
    ])
  })

  it('parses formatting inside the label', () => {
    expect(parseRichText('[a **b**](https://x.com)')).toEqual([link('https://x.com', t('a '), b(t('b')))])
  })

  it('lets formatting wrap the link', () => {
    expect(parseRichText('**[a](x.com)** and *see [b](y.com)*')).toEqual([
      b(link('https://x.com', t('a'))),
      t(' and '),
      i(t('see '), link('https://y.com', t('b'))),
    ])
  })

  it('never pairs markers across a link edge', () => {
    expect(parseRichText('*a [b*](x.com)')).toEqual([t('*a '), link('https://x.com', t('b*'))])
  })

  it('does not read a URL label or target as a bare URL', () => {
    expect(parseRichText('[https://x.com](https://y.com)')).toEqual([
      link('https://y.com', t('https://x.com')),
    ])
  })

  it('leaves links to non-web targets as text', () => {
    expect(parseRichText('[x](javascript:alert)')).toEqual([t('[x](javascript:alert)')])
    expect(parseRichText('[x](not a url)')).toEqual([t('[x](not a url)')])
  })

  it('reads escaped brackets as literal', () => {
    expect(parseRichText('[a\\](x.com)')).toEqual([t('[a](x.com)')])
    expect(parseRichText('[a \\[1\\]](x.com)')).toEqual([link('https://x.com', t('a [1]'))])
  })

  it('mixes with bare URLs on one line', () => {
    expect(parseRichText('[a](x.com) https://y.com')).toEqual([
      link('https://x.com', t('a')),
      t(' '),
      { type: 'url', text: 'https://y.com', href: 'https://y.com' },
    ])
  })

  it('escapes only a ] before ( in running text, and all brackets in labels', () => {
    expect(escapeFormatting('[sic] [a](b)')).toBe('[sic] [a\\](b)')
    expect(escapeFormatting('a [1]', { inLabel: true })).toBe('a \\[1\\]')
  })

  it('strips to the label', () => {
    expect(stripFormatting('see [**this**](x.com)')).toBe('see this')
  })
})
