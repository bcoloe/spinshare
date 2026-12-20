import { Extension, InputRule, PasteRule, markInputRule, markPasteRule } from '@tiptap/core'
import type { Extensions } from '@tiptap/core'
import Document from '@tiptap/extension-document'
import Paragraph from '@tiptap/extension-paragraph'
import Text from '@tiptap/extension-text'
import HardBreak from '@tiptap/extension-hard-break'
import History from '@tiptap/extension-history'
import Placeholder from '@tiptap/extension-placeholder'
import Link from '@tiptap/extension-link'
import Bold, {
  starInputRegex as boldStarInput,
  starPasteRegex as boldStarPaste,
} from '@tiptap/extension-bold'
import Italic, {
  starInputRegex as italicStarInput,
  starPasteRegex as italicStarPaste,
  underscoreInputRegex as italicUnderscoreInput,
  underscorePasteRegex as italicUnderscorePaste,
} from '@tiptap/extension-italic'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import Suggestion from '@tiptap/suggestion'
import type { SuggestionKeyDownProps } from '@tiptap/suggestion'
import { emojiFor } from '../../utils/emoji'
import { findLinks, normalizeLinkTarget } from '../../utils/links'
import { docToMarkdown } from '../../utils/richTextDoc'

/**
 * The rich editor's schema and behaviour, kept to exactly what the stored text
 * format can express: paragraphs, line breaks, bold, italic and labelled links.
 * Nothing else is loaded, so markdown-ish typing like `# ` or `- ` stays plain
 * text. Bare URLs are plain text too, only styled, since that is all they are
 * when stored.
 */

// `**x**` for bold; `*x*` or `_x_` for italic. Tiptap's `__x__` bold shortcut
// is left out — the stored format has no double-underscore form. The underscore
// rule only fires after whitespace, so snake_case and usernames are safe.
const StarBold = Bold.extend({
  addInputRules() {
    return [markInputRule({ find: boldStarInput, type: this.type })]
  },
  addPasteRules() {
    return [markPasteRule({ find: boldStarPaste, type: this.type })]
  },
})

const StarItalic = Italic.extend({
  addInputRules() {
    return [
      markInputRule({ find: italicStarInput, type: this.type }),
      markInputRule({ find: italicUnderscoreInput, type: this.type }),
    ]
  },
  addPasteRules() {
    return [
      markPasteRule({ find: italicStarPaste, type: this.type }),
      markPasteRule({ find: italicUnderscorePaste, type: this.type }),
    ]
  },
})

// A shortcode must start a word: `1:100:5` is a ratio, not 1💯5.
const SHORTCODE_TYPED = /(?:^|\s)(:([a-z0-9_+-]{1,32}):)$/i
const SHORTCODE_PASTED = /(?:^|\s)(:([a-z0-9_+-]{1,32}):)/gi

/** Typed or pasted `:shortcode:` becomes its emoji, so Unicode is what gets stored. */
const EmojiShortcodes = Extension.create({
  name: 'emojiShortcodes',

  addInputRules() {
    return [
      new InputRule({
        find: SHORTCODE_TYPED,
        handler: ({ state, range, match }) => {
          const emoji = emojiFor(match[2])
          if (!emoji) return null
          // The match may include the whitespace before the ':'; keep it.
          const start = range.from + match[0].length - match[1].length
          state.tr.insertText(emoji, start, range.to)
        },
      }),
    ]
  },

  addPasteRules() {
    return [
      new PasteRule({
        find: SHORTCODE_PASTED,
        handler: ({ state, range, match }) => {
          const emoji = emojiFor(match[2])
          if (!emoji) return null
          const start = range.from + match[0].length - match[1].length
          state.tr.insertText(emoji, start, range.to)
        },
      }),
    ]
  },
})

// `[label](target)` just typed (ending at the caret) or anywhere in a paste.
const LABELLED_TYPED = /\[([^[\]\n]+)\]\(([^\s()<>"\\]+)\)$/
const LABELLED_PASTED = /\[([^[\]\n]+)\]\(([^\s()<>"\\]+)\)/g

/**
 * Labelled links, as the `link` mark. Clicking one in the editor places the
 * caret rather than following it; the toolbar's link control edits it.
 *
 * Tiptap's own autolink and paste handling are off — they use a different URL
 * detector (which, for one, links email addresses) — in favour of rules built
 * on `links.ts`: selecting text and pasting a web address links the text, and
 * typing or pasting `[label](target)` becomes a link on the spot. Typing past
 * the end of a link doesn't extend it.
 */
const WebLink = Link.extend({
  inclusive: false,

  addInputRules() {
    const type = this.type
    return [
      new InputRule({
        find: LABELLED_TYPED,
        handler: ({ state, range, match }) => {
          const href = normalizeLinkTarget(match[2])
          if (!href) return null
          const marks = state.doc.resolve(range.from).marks().filter((m) => m.type !== type)
          state.tr
            .replaceWith(range.from, range.to, state.schema.text(match[1], [...marks, type.create({ href })]))
            .removeStoredMark(type)
        },
      }),
    ]
  },

  addPasteRules() {
    const type = this.type
    return [
      new PasteRule({
        find: LABELLED_PASTED,
        handler: ({ state, range, match }) => {
          const href = normalizeLinkTarget(match[2])
          if (!href) return null
          const marks = state.doc.resolve(range.from).marks().filter((m) => m.type !== type)
          state.tr.replaceWith(range.from, range.to, state.schema.text(match[1], [...marks, type.create({ href })]))
        },
      }),
    ]
  },

  addProseMirrorPlugins() {
    const type = this.type
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        key: new PluginKey('pasteLinkOverSelection'),
        props: {
          handlePaste: (view, event) => {
            const { from, to, empty } = view.state.selection
            if (empty) return false
            const pasted = event.clipboardData?.getData('text/plain').trim() ?? ''
            const href = /\s/.test(pasted) ? null : normalizeLinkTarget(pasted)
            if (!href) return false
            view.dispatch(view.state.tr.addMark(from, to, type.create({ href })))
            return true
          },
        },
      }),
    ]
  },
}).configure({
  openOnClick: false,
  autolink: false,
  linkOnPaste: false,
  // Plain styling in the editor: no new-tab target, and the class gives it the
  // same look as a highlighted bare URL.
  HTMLAttributes: { target: null, rel: null, class: 'rich-link' },
  isAllowedUri: (url) => normalizeLinkTarget(url) !== null,
})

/**
 * Style URLs as links while typing, so the author sees what will be clickable.
 * A decoration, not a mark: nothing about it is stored, and it uses the same
 * detector as the renderer, so the two always agree.
 */
const LinkHighlight = Extension.create({
  name: 'linkHighlight',
  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('linkHighlight'),
        props: {
          decorations: (state) => {
            const decorations: Decoration[] = []
            state.doc.descendants((block, blockPos) => {
              if (!block.isTextblock) return true
              // Adjacent text nodes (split by bold/italic) form one run; a hard
              // break ends it, just as a line ends a URL in stored text.
              let run = ''
              let runStart = 0
              const flush = () => {
                for (const link of findLinks(run)) {
                  decorations.push(
                    Decoration.inline(runStart + link.start, runStart + link.end, { class: 'rich-link' }),
                  )
                }
                run = ''
              }
              block.forEach((child, offset) => {
                if (!child.isText) return flush()
                if (!run) runStart = blockPos + 1 + offset
                run += child.text
              })
              flush()
              return false
            })
            return DecorationSet.create(state.doc, decorations)
          },
        },
      }),
    ]
  },
})

/**
 * Refuse edits that would push the stored text past `maxLength`. The limit is
 * on the stored form (markers included), since that's what the server checks.
 * An edit that doesn't grow the text is always allowed, so loading content that
 * is already long — or deleting from it — can never be blocked.
 */
function maxLengthExtension(maxLength: number) {
  return Extension.create({
    name: 'maxStoredLength',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: new PluginKey('maxStoredLength'),
          filterTransaction: (tr) => {
            if (!tr.docChanged) return true
            const next = docToMarkdown(tr.doc).length
            return next <= maxLength || next <= docToMarkdown(tr.before).length
          },
        }),
      ]
    },
  })
}

export interface SuggestionItem {
  key: string
  /** Text inserted in place of the trigger and query. */
  insert: string
  /** Leading glyph in the dropdown (the emoji itself, or nothing). */
  icon?: string
  label: string
}

/** What the component needs to show a suggestion list and act on it. */
export interface ActiveSuggestion {
  items: SuggestionItem[]
  select: (item: SuggestionItem) => void
}

export interface SuggestionHandlers {
  /** Called with the current list, or null when it closes. */
  onChange: (active: ActiveSuggestion | null) => void
  /** Arrow / Enter / Tab / Escape while a list is open. Return true if handled. */
  onKeyDown: (props: SuggestionKeyDownProps) => boolean
}

function suggestionExtension(
  name: string,
  char: string,
  items: (query: string) => SuggestionItem[],
  handlers: SuggestionHandlers,
) {
  return Extension.create({
    name,
    addProseMirrorPlugins() {
      return [
        Suggestion<SuggestionItem, SuggestionItem>({
          editor: this.editor,
          pluginKey: new PluginKey(name),
          char,
          items: ({ query }) => items(query),
          command: ({ editor, range, props }) => {
            editor.chain().focus().insertContentAt(range, `${props.insert} `).run()
          },
          render: () => {
            const report = (props: { items: SuggestionItem[]; command: (item: SuggestionItem) => void }) =>
              handlers.onChange(props.items.length ? { items: props.items, select: props.command } : null)
            return {
              onStart: report,
              onUpdate: report,
              onExit: () => handlers.onChange(null),
              onKeyDown: handlers.onKeyDown,
            }
          },
        }),
      ]
    },
  })
}

export interface EditorConfig {
  placeholder?: string
  maxLength: number
  /** `@handle` completions; omit to disable mentions. */
  mentionItems?: (query: string) => SuggestionItem[]
  emojiItems: (query: string) => SuggestionItem[]
  suggestions: SuggestionHandlers
}

export function editorExtensions(config: EditorConfig): Extensions {
  return [
    Document,
    Paragraph,
    Text,
    HardBreak,
    History,
    StarBold,
    StarItalic,
    WebLink,
    EmojiShortcodes,
    LinkHighlight,
    Placeholder.configure({ placeholder: config.placeholder ?? '' }),
    maxLengthExtension(config.maxLength),
    suggestionExtension('emojiSuggestion', ':', config.emojiItems, config.suggestions),
    ...(config.mentionItems
      ? [suggestionExtension('mentionSuggestion', '@', config.mentionItems, config.suggestions)]
      : []),
  ]
}
