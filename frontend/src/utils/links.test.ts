import { describe, it, expect } from 'vitest'
import { findLinks, linkHref, normalizeLinkTarget } from './links'

const urls = (text: string) => findLinks(text).map((l) => l.text)

describe('findLinks', () => {
  it('finds http, https and www URLs with their offsets', () => {
    expect(findLinks('a https://x.com b')).toEqual([{ start: 2, end: 15, text: 'https://x.com' }])
    expect(urls('http://x.com and www.y.org/z')).toEqual(['http://x.com', 'www.y.org/z'])
  })

  it('keeps paths, queries and fragments', () => {
    expect(urls('https://open.spotify.com/album/abc?si=1_2&t=3#frag')).toEqual([
      'https://open.spotify.com/album/abc?si=1_2&t=3#frag',
    ])
  })

  it.each([
    ['see https://x.com.', 'https://x.com'],
    ['https://x.com, then', 'https://x.com'],
    ['really?! https://x.com?!', 'https://x.com'],
    ['(https://x.com)', 'https://x.com'],
    ['*https://x.com*', 'https://x.com'],
    ['https://en.wikipedia.org/wiki/Album_(disambiguation)', 'https://en.wikipedia.org/wiki/Album_(disambiguation)'],
  ])('trims sentence punctuation in %j', (text, url) => {
    expect(urls(text)).toEqual([url])
  })

  it.each([
    'javascript:alert(1)',
    'ftp://x.com',
    'foohttps://x.com',
    'me@www.example.com',
    'just https:// alone',
    'www.',
  ])('ignores %j', (text) => {
    expect(findLinks(text)).toEqual([])
  })

  it('stops at whitespace, quotes, angle brackets and backslashes', () => {
    expect(urls('<https://x.com> "https://y.com" https://z.com\\*')).toEqual([
      'https://x.com',
      'https://y.com',
      'https://z.com',
    ])
  })
})

describe('linkHref', () => {
  it('adds https to www links and leaves schemed ones alone', () => {
    expect(linkHref('www.x.com')).toBe('https://www.x.com')
    expect(linkHref('http://x.com')).toBe('http://x.com')
    expect(linkHref('HTTPS://x.com')).toBe('HTTPS://x.com')
  })
})

describe('normalizeLinkTarget', () => {
  it.each([
    ['test.com', 'https://test.com'],
    ['  www.test.com/a?b=1#c ', 'https://www.test.com/a?b=1#c'],
    ['https://test.com', 'https://test.com'],
    ['http://sub.test.co.uk:8080/x', 'http://sub.test.co.uk:8080/x'],
    ['https://en.wikipedia.org/wiki/A_(b)', 'https://en.wikipedia.org/wiki/A_%28b%29'],
  ])('accepts %j', (input, href) => {
    expect(normalizeLinkTarget(input)).toBe(href)
    // A fixed point, so the writer and parser agree on it.
    expect(normalizeLinkTarget(href)).toBe(href)
  })

  it.each([
    '',
    'javascript:alert(1)',
    'mailto:a@b.com',
    'a@b.com',
    'ftp://test.com',
    'https://',
    'not a url',
    'localhost',
    '/relative/path',
    'test.com/a b',
    'test.c',
  ])('rejects %j', (input) => {
    expect(normalizeLinkTarget(input)).toBeNull()
  })
})
