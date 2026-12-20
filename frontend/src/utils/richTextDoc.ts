import type { JSONContent } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import { normalizeLinkTarget } from './links'
import { escapeFormatting, parseRichText } from './richText'
import type { RichNode } from './richText'

/**
 * Conversion between the stored text format (see `richText.ts`) and the rich
 * editor's document.
 *
 * The editor shows formatting rather than markers, but what is stored never
 * changes: one line of text per paragraph (or hard break), `**bold**` and
 * `*italic*` around formatted runs, `[label](href)` around linked runs, and
 * literal markers escaped. Everything that renders stored text therefore keeps
 * working unchanged.
 *
 * A labelled link is a `link` mark in the editor. A bare URL is plain text
 * there — the editor highlights it — exactly as it is in storage.
 */

type Mark = 'bold' | 'italic'

function nodesToContent(nodes: RichNode[], marks: Mark[] = [], href?: string): JSONContent[] {
  return nodes.flatMap((node) => {
    if (node.type === 'text' || node.type === 'url') {
      if (!node.text) return []
      const all = [
        ...marks.map((type) => ({ type })),
        ...(href ? [{ type: 'link', attrs: { href } }] : []),
      ]
      return [{ type: 'text', text: node.text, ...(all.length ? { marks: all } : {}) }]
    }
    if (node.type === 'link') return nodesToContent(node.children, marks, node.href)
    const next = marks.includes(node.type) ? marks : [...marks, node.type]
    return nodesToContent(node.children, next, href)
  })
}

/** Stored text → editor document. One paragraph per line. */
export function markdownToDoc(text: string): JSONContent {
  return {
    type: 'doc',
    content: text.split('\n').map((line) => {
      const content = nodesToContent(parseRichText(line))
      return content.length ? { type: 'paragraph', content } : { type: 'paragraph' }
    }),
  }
}

interface Piece {
  text: string
  bold: boolean
  italic: boolean
  /** The link this text is part of, if any. */
  href?: string
  /** Already-written stored text (a whole link), copied out as is. */
  raw?: boolean
}

const MARKER: Record<Mark, string> = { bold: '**', italic: '*' }

const has = (piece: Piece, mark: Mark) => piece[mark]

/**
 * Write one line's formatted pieces as text, each run of pieces sharing a link
 * as one `[label](href)`.
 *
 * Emphasis can't cross a link's edge, so formatting that covers the whole link
 * is written around it and the rest inside its label: a bold link is
 * `**[a](x)**`, a link with one bold word `[a **b**](x)`.
 */
function writeLine(pieces: Piece[]): string {
  const runs: Piece[] = []
  for (let k = 0; k < pieces.length; ) {
    const href = pieces[k].href
    let n = k + 1
    while (href && n < pieces.length && pieces[n].href === href) n++
    if (!href) {
      runs.push(pieces[k])
    } else {
      const group = pieces.slice(k, n)
      const bold = group.every((p) => p.bold)
      const italic = group.every((p) => p.italic)
      const label = writeRuns(
        group.map((p) => ({ text: p.text, bold: p.bold && !bold, italic: p.italic && !italic })),
        true,
      )
      runs.push({ text: `[${label}](${href})`, bold, italic, raw: true })
    }
    k = n
  }
  return writeRuns(runs, false)
}

/**
 * Write formatted pieces (no links left among them) as text.
 *
 * Emphasis must hug its content to parse, so whitespace at the edge of a
 * formatted run is moved outside its markers. Markers nest like tags: when two
 * open together, the one that runs longer goes outside, and closing a mark
 * closes (then reopens) anything opened inside it. What comes out reads back
 * through `parseRichText` to the same pieces, adjacent runs included.
 */
function writeRuns(pieces: Piece[], inLabel: boolean): string {
  // Split off edge whitespace, then give each whitespace segment only the marks
  // the text on *both* sides of it shares: inside a bold run a space stays
  // bold, but at the run's edge it falls outside the markers.
  const segments = pieces.flatMap((p) => {
    if (p.raw) return [{ ...p, space: false }]
    const [, lead, core, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(p.text)!
    return [
      { ...p, text: lead, space: true },
      { ...p, text: core, space: false },
      { ...p, text: trail, space: true },
    ].filter((seg) => seg.text)
  })
  const split: Piece[] = segments.map((seg, k) => {
    if (!seg.space) return seg
    const before = segments.slice(0, k).reverse().find((s) => !s.space)
    const after = segments.slice(k + 1).find((s) => !s.space)
    return {
      text: seg.text,
      bold: !!before?.bold && !!after?.bold,
      italic: !!before?.italic && !!after?.italic,
    }
  })

  // How many pieces, from index `k` on, carry `mark` without a break.
  const runLength = (k: number, mark: Mark) => {
    let n = 0
    while (k + n < split.length && has(split[k + n], mark)) n++
    return n
  }

  let out = ''
  const open: Mark[] = []
  split.forEach((piece, k) => {
    // Close from the innermost out down to the first mark this piece drops.
    const firstDropped = open.findIndex((mark) => !has(piece, mark))
    if (firstDropped !== -1) {
      const closing = open.splice(firstDropped)
      for (const mark of [...closing].reverse()) out += MARKER[mark]
    }
    // Open what's missing, longest-running first so it ends up outermost.
    const opening = (['bold', 'italic'] as const)
      .filter((mark) => has(piece, mark) && !open.includes(mark))
      .sort((a, b) => runLength(k, b) - runLength(k, a))
    for (const mark of opening) {
      out += MARKER[mark]
      open.push(mark)
    }
    out += piece.raw ? piece.text : escapeFormatting(piece.text, { inLabel })
  })
  for (const mark of [...open].reverse()) out += MARKER[mark]
  return out
}

/** Editor document → stored text. */
export function docToMarkdown(doc: ProseMirrorNode): string {
  const lines: string[] = []
  doc.forEach((block) => {
    // A hard break (Shift+Enter) is a line break just like a new paragraph.
    let pieces: Piece[] = []
    block.forEach((inline) => {
      if (inline.type.name === 'hardBreak') {
        lines.push(writeLine(pieces))
        pieces = []
        return
      }
      if (!inline.isText) return
      const link = inline.marks.find((m) => m.type.name === 'link')
      pieces.push({
        text: inline.text ?? '',
        bold: inline.marks.some((m) => m.type.name === 'bold'),
        italic: inline.marks.some((m) => m.type.name === 'italic'),
        // A link to anything but a web address (pasted HTML can carry one) is
        // dropped, leaving its text.
        href: link ? normalizeLinkTarget(String(link.attrs.href ?? '')) ?? undefined : undefined,
      })
    })
    lines.push(writeLine(pieces))
  })
  return lines.join('\n')
}
