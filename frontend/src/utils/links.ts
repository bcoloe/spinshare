/**
 * Bare-URL detection for user-authored text (chat messages, review comments).
 *
 * Only `http://`, `https://` and `www.` URLs count, so every link we render
 * has a web scheme — `javascript:` and friends can never become an href. The
 * one detector is shared by the renderer, the stored-text writer and the
 * editor's highlighting, so all three always agree on what is a link.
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
// text. Not preceded by a letter, digit or `@`, so `foohttp://` and emails
// like `me@www.example.com` are left alone.
const URL_PATTERN = /(?<![\p{L}\p{N}@])(?:https?:\/\/|www\.)[^\s<>"\\]+/giu

// Characters that usually end the sentence around a URL rather than the URL
// itself: "see https://x.com." or "*https://x.com*". The private-use range
// covers escaped markers while the parser has them swapped out.
const TRAILING = /[.,;:!?'"*_\uE000-\uE002]$/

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
