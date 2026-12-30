import { describe, expect, it } from 'vitest'
import type { AlbumResponse } from '../types/album'
import type { AlbumSearchResult } from '../services/albumSearchService'
import { albumIdentityKeys, matchesAnyKey, nominatedKeysForGroup } from './nominatedAlbums'

function album(overrides: Partial<AlbumResponse> = {}): AlbumResponse {
  return {
    id: 1,
    spotify_album_id: null,
    apple_music_album_id: null,
    youtube_music_id: null,
    artist_url: null,
    wikipedia_url: null,
    title: 'Title',
    artist: 'Artist',
    release_date: null,
    cover_url: null,
    added_at: '2026-01-01T00:00:00Z',
    genres: [],
    ...overrides,
  }
}

function searchResult(overrides: Partial<AlbumSearchResult> = {}): AlbumSearchResult {
  return {
    album_id: null,
    spotify_album_id: null,
    apple_music_album_id: null,
    youtube_music_id: null,
    artist_url: null,
    title: 'Title',
    artist: 'Artist',
    release_date: null,
    cover_url: null,
    genres: [],
    ...overrides,
  }
}

describe('albumIdentityKeys', () => {
  it('uses id for stored albums and album_id for search results', () => {
    expect(albumIdentityKeys(album({ id: 7 }))).toEqual(['db:7'])
    expect(albumIdentityKeys(searchResult({ album_id: 7 }))).toEqual(['db:7'])
  })

  it('includes every service id that is set', () => {
    expect(
      albumIdentityKeys(
        searchResult({ spotify_album_id: 's', apple_music_album_id: 'a', youtube_music_id: 'y' }),
      ),
    ).toEqual(['spotify:s', 'apple:a', 'ytm:y'])
  })

  it('returns nothing for a result with no ids', () => {
    expect(albumIdentityKeys(searchResult())).toEqual([])
  })
})

describe('nominatedKeysForGroup', () => {
  const nominations = [
    { album: album({ id: 1, spotify_album_id: 'sp1' }), nominated_group_ids: [10, 20] },
    { album: album({ id: 2, apple_music_album_id: 'am2' }), nominated_group_ids: [20] },
  ]

  it('collects keys only for albums nominated to the group', () => {
    expect(nominatedKeysForGroup(nominations, 10)).toEqual(new Set(['db:1', 'spotify:sp1']))
  })

  it('is empty when no group is chosen', () => {
    expect(nominatedKeysForGroup(nominations, undefined).size).toBe(0)
  })

  it('matches a search result not yet in the database by service id', () => {
    const keys = nominatedKeysForGroup(nominations, 20)
    expect(matchesAnyKey(keys, searchResult({ apple_music_album_id: 'am2' }))).toBe(true)
    expect(matchesAnyKey(keys, searchResult({ spotify_album_id: 'other' }))).toBe(false)
  })
})
