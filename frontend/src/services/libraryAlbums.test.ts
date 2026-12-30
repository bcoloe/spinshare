import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchSavedAlbums } from './spotifyApiClient'
import { fetchLibraryAlbums } from './appleMusicApiClient'

const mockFetch = vi.fn()
vi.stubGlobal('fetch', mockFetch)

function jsonResponse(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as Response
}

afterEach(() => mockFetch.mockReset())

describe('fetchSavedAlbums', () => {
  it('maps saved albums to search results and computes the next offset', async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({
        total: 120,
        next: 'https://api.spotify.com/v1/me/albums?offset=100&limit=50',
        items: [
          {
            added_at: '2026-01-01T00:00:00Z',
            album: {
              id: 'sp1',
              name: 'Album',
              release_date: '2020-05-01',
              images: [{ url: 'big.jpg' }, { url: 'small.jpg' }],
              artists: [{ name: 'A' }, { name: 'B' }],
            },
          },
        ],
      }),
    )

    const page = await fetchSavedAlbums('tok', 50)

    expect(mockFetch.mock.calls[0][0]).toBe('https://api.spotify.com/v1/me/albums?limit=50&offset=50')
    expect(page.items).toEqual([
      expect.objectContaining({
        album_id: null,
        spotify_album_id: 'sp1',
        title: 'Album',
        artist: 'A, B',
        release_date: '2020-05-01',
        cover_url: 'big.jpg',
      }),
    ])
    expect(page.nextOffset).toBe(100)
    expect(page.total).toBe(120)
  })

  it('reports no next page on the last page', async () => {
    mockFetch.mockResolvedValue(jsonResponse({ total: 1, next: null, items: [] }))
    expect((await fetchSavedAlbums('tok')).nextOffset).toBeNull()
  })
})

describe('fetchLibraryAlbums', () => {
  it('uses catalog ids and skips albums with no catalog match', async () => {
    mockFetch.mockResolvedValue(
      jsonResponse({
        next: '/v1/me/library/albums?offset=100',
        meta: { total: 250 },
        data: [
          {
            id: 'l.abc',
            attributes: {
              name: 'In catalog',
              artistName: 'Artist',
              releaseDate: '2019',
              artwork: { url: 'https://img/{w}x{h}.jpg' },
              genreNames: ['Rock'],
            },
            relationships: { catalog: { data: [{ id: '12345' }] } },
          },
          {
            id: 'l.upload',
            attributes: { name: 'Personal upload', artistName: 'Me' },
            relationships: { catalog: { data: [] } },
          },
        ],
      }),
    )

    const page = await fetchLibraryAlbums('dev', 'user')

    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toContain('/v1/me/library/albums?include=catalog')
    expect(init.headers['Music-User-Token']).toBe('user')
    expect(page.items).toEqual([
      expect.objectContaining({
        apple_music_album_id: '12345',
        spotify_album_id: null,
        title: 'In catalog',
        cover_url: 'https://img/300x300.jpg',
        genres: ['Rock'],
      }),
    ])
    // Advances by the raw page size, not the filtered count.
    expect(page.nextOffset).toBe(2)
    expect(page.total).toBe(250)
  })

  it('throws on an API error', async () => {
    mockFetch.mockResolvedValue({ ok: false, status: 401 } as Response)
    await expect(fetchLibraryAlbums('dev', 'user')).rejects.toThrow('401')
  })
})
