import { describe, expect, it } from 'vitest'
import type { AlbumSearchResult } from '../services/albumSearchService'
import { filterLibrary, type LibraryViewOptions } from './libraryView'

function album(title: string, artist: string, id = title): AlbumSearchResult {
  return {
    album_id: null,
    spotify_album_id: id,
    apple_music_album_id: null,
    youtube_music_id: null,
    artist_url: null,
    title,
    artist,
    release_date: null,
    cover_url: null,
    genres: [],
  }
}

const albums = [
  album('blue Train', 'John Coltrane'),
  album('Kind of Blue', 'Miles Davis'),
  album('A Love Supreme', 'John Coltrane'),
  album('Album 10', 'Zed'),
  album('Album 9', 'Zed'),
]

const defaults: LibraryViewOptions = {
  query: '',
  hideNominated: false,
  isNominated: () => false,
}

const titles = (list: AlbumSearchResult[]) => list.map((a) => a.title)

describe('filterLibrary', () => {
  it('keeps the service order', () => {
    expect(titles(filterLibrary(albums, defaults))).toEqual(titles(albums))
  })

  it('filters by title or artist', () => {
    expect(titles(filterLibrary(albums, { ...defaults, query: ' coltrane ' }))).toEqual([
      'blue Train',
      'A Love Supreme',
    ])
  })

  it('hides nominated albums only when asked', () => {
    const isNominated = (a: AlbumSearchResult) => a.artist === 'Zed'
    expect(filterLibrary(albums, { ...defaults, isNominated })).toHaveLength(5)
    expect(titles(filterLibrary(albums, { ...defaults, isNominated, hideNominated: true }))).toEqual([
      'blue Train',
      'Kind of Blue',
      'A Love Supreme',
    ])
  })
})
