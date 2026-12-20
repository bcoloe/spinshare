/**
 * Link rules for user-authored text (chat messages, review comments).
 *
 * Two kinds of link exist. A bare URL in the text (`findLinks`) counts only
 * with `http://`, `https://` or `www.` in front. A labelled link's target
 * (`normalizeLinkTarget`) may also be a bare domain like `example.com`. Either
 * way every href is a web address — `javascript:` and friends never become
 * one. These rules are shared by the renderer, the stored-text writer and the
 * editor, so all of them always agree on what is a link.
 */

export interface FoundLink {
  /** Offset of the URL's first character in the searched text. */
  start: number
  /** Offset just past its last character. */
  end: number
  /** The URL as written. */
  text: string
}

// A URL runs to the next whitespace or character that can't appear unencoded
// in one. Backslash is excluded so it keeps its meaning as an escape in stored
// text, and the parser's private-use placeholders are never part of one. Not
// preceded by a letter, digit or `@`, so `foohttp://` and emails
// like `me@www.example.com` are left alone.
const URL_PATTERN = /(?<![\p{L}\p{N}@])(?:https?:\/\/|www\.)[^\s<>"\\\ue100-\uf8ff]+/giu

// Characters that usually end the sentence around a URL rather than the URL
// itself: "see https://x.com." or "*https://x.com*". The private-use range
// covers escaped markers while the parser has them swapped out.
const TRAILING = /[.,;:!?'"*_\uE000-\uE004]$/

/** Drop trailing punctuation, and closing brackets that the URL never opened. */
function trimTrailing(url: string): string {
  let out = url
  for (;;) {
    if (TRAILING.test(out)) {
      out = out.slice(0, -1)
      continue
    }
    const close = out[out.length - 1]
    const open = close === ')' ? '(' : close === ']' ? '[' : undefined
    if (open && out.split(open).length < out.split(close!).length) {
      out = out.slice(0, -1)
      continue
    }
    return out
  }
}

/** Every URL in `text`, in order. */
export function findLinks(text: string): FoundLink[] {
  const links: FoundLink[] = []
  for (const match of text.matchAll(URL_PATTERN)) {
    const url = trimTrailing(match[0])
    // Nothing left past the prefix: a lone "https://" or "www." isn't a link.
    if (!/^(?:https?:\/\/|www\.)./i.test(url)) continue
    links.push({ start: match.index, end: match.index + url.length, text: url })
  }
  return links
}

/** The href to open for a URL as written: `www.` links get an https scheme. */
export function linkHref(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`
}

// A host name with a real-looking TLD, an optional port, then a path, query or
// fragment (or nothing). `javascript:alert(1)` fails it: no dot before the colon.
const BARE_DOMAIN =
  /^(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+\p{L}{2,}(?::\d{1,5})?(?:[/?#]|$)/u

/**
 * The href for a labelled link's target as the author typed it — `test.com`,
 * `www.test.com` or `https://test.com/x` — or null when it isn't a web
 * address. Bare domains gain `https://`. Parentheses are percent-encoded so
 * the result always fits inside the stored `[text](target)` form, and the
 * result is a fixed point: normalizing it again changes nothing.
 */
export function normalizeLinkTarget(input: string): string | null {
  const url = input.trim()
  if (!url || /[\s<>"\\]/.test(url)) return null
  let href: string
  if (/^https?:\/\//i.test(url)) {
    if (!BARE_DOMAIN.test(url.replace(/^https?:\/\//i, ''))) return null
    href = url
  } else if (BARE_DOMAIN.test(url)) {
    href = `https://${url}`
  } else {
    return null
  }
  return href.replace(/\(/g, '%28').replace(/\)/g, '%29')
}
