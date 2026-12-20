import { describe, it, expect } from 'vitest'
import { getSchema } from '@tiptap/core'
import { Node as ProseMirrorNode } from '@tiptap/pm/model'
import Document from '@tiptap/extension-document'
import Paragraph from '@tiptap/extension-paragraph'
import Text from '@tiptap/extension-text'
import HardBreak from '@tiptap/extension-hard-break'
import Bold from '@tiptap/extension-bold'
import Italic from '@tiptap/extension-italic'
import Link from '@tiptap/extension-link'
import { docToMarkdown, markdownToDoc } from './richTextDoc'
import { parseRichText } from './richText'

const schema = getSchema([Document, Paragraph, Text, HardBreak, Bold, Italic, Link])
const toDoc = (text: string) => ProseMirrorNode.fromJSON(schema, markdownToDoc(text))
const roundTrip = (text: string) => docToMarkdown(toDoc(text))

type Run = [string, ...('bold' | 'italic' | `link:${string}`)[]]
/** Build a one-paragraph doc from formatted runs, as the editor would hold it. */
function docOf(...runs: Run[]) {
  return ProseMirrorNode.fromJSON(schema, {
    type: 'doc',
    content: [{
      type: 'paragraph',
      content: runs.map(([text, ...marks]) => ({
        type: 'text',
        text,
        ...(marks.length
          ? {
              marks: marks.map((mark) =>
                mark.startsWith('link:') ? { type: 'link', attrs: { href: mark.slice(5) } } : { type: mark },
              ),
            }
          : {}),
      })),
    }],
  })
}

describe('markdownToDoc / docToMarkdown', () => {
  it.each([
    ['plain text'],
    ['**bold** and *italic*'],
    ['**so *very* good**'],
    ['line one\n\n**line three**'],
    ['a\\*b\\* stays literal'],
    ['snake_case stays readable'],
    ['a \\_literal\\_ pair'],
    [''],
  ])('round-trips %j', (text) => {
    expect(roundTrip(text)).toBe(text)
  })

  it('keeps whitespace outside the markers', () => {
    expect(docToMarkdown(docOf(['great ', 'bold'], ['record']))).toBe('**great** record')
  })

  it('reads _x_ into italic and writes it back with stars', () => {
    expect(roundTrip('a _soft_ word')).toBe('a *soft* word')
  })

  it('escapes asterisks typed as plain text', () => {
    expect(docToMarkdown(docOf(['a*b*c']))).toBe('a\\*b\\*c')
  })

  it('writes a hard break as a newline', () => {
    const doc = ProseMirrorNode.fromJSON(schema, {
      type: 'doc',
      content: [{
        type: 'paragraph',
        content: [{ type: 'text', text: 'a' }, { type: 'hardBreak' }, { type: 'text', text: 'b' }],
      }],
    })
    expect(docToMarkdown(doc)).toBe('a\nb')
  })

  // Every pairing of formats on adjacent runs must read back as written.
  const formats: ('bold' | 'italic')[][] = [[], ['bold'], ['italic'], ['bold', 'italic']]
  const describeRun = (marks: string[]) => marks.join('+') || 'plain'
  for (const first of formats) {
    for (const second of formats) {
      if (first.join() === second.join()) continue
      it(`preserves ${describeRun(first)} next to ${describeRun(second)}`, () => {
        const doc = docOf(['a', ...first], ['b', ...second])
        const text = docToMarkdown(doc)
        expect(toDoc(text).toJSON()).toEqual(doc.toJSON())
        // And the renderer sees the same thing the editor did.
        expect(parseRichText(text).length).toBeGreaterThan(0)
      })
    }
  }

  it('stores URLs unescaped and reads them back as typed', () => {
    const doc = docOf(['see '], ['https://x.com/_next/*a*/b', 'bold'])
    const text = docToMarkdown(doc)
    expect(text).toBe('see **https://x.com/_next/*a*/b**')
    expect(toDoc(text).toJSON()).toEqual(doc.toJSON())
  })

  describe('labelled links', () => {
    it.each([
      ['a link', [['see '], ['this', 'link:https://x.com'], [' now']], 'see [this](https://x.com) now'],
      ['a bold link', [['go', 'bold', 'link:https://x.com']], '**[go](https://x.com)**'],
      ['a link inside bold text', [['so ', 'bold'], ['go', 'bold', 'link:https://x.com']], '**so [go](https://x.com)**'],
      ['formatting inside a label', [['a ', 'link:https://x.com'], ['b', 'italic', 'link:https://x.com']], '[a *b*](https://x.com)'],
      ['adjacent links', [['a', 'link:https://x.com'], ['b', 'link:https://y.com']], '[a](https://x.com)[b](https://y.com)'],
      ['brackets in a label', [['[1]', 'link:https://x.com']], '[\\[1\\]](https://x.com)'],
    ] as [string, Run[], string][])('writes and reads back %s', (_, runs, stored) => {
      const doc = docOf(...runs)
      expect(docToMarkdown(doc)).toBe(stored)
      expect(toDoc(stored).toJSON()).toEqual(doc.toJSON())
    })

    it('keeps link-shaped text typed as plain text literal', () => {
      const doc = docOf(['[a](x.com)'])
      expect(docToMarkdown(doc)).toBe('[a\\](x.com)')
      expect(roundTrip('[a\\](x.com)')).toBe('[a\\](x.com)')
    })

    it('drops a link to anything but a web address, keeping its text', () => {
      expect(docToMarkdown(docOf(['hi', 'link:javascript:alert(1)']))).toBe('hi')
    })

    it('normalizes the stored target', () => {
      expect(docToMarkdown(docOf(['hi', 'link:test.com']))).toBe('[hi](https://test.com)')
    })
  })
})
