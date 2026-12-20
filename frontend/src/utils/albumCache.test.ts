import { describe, it, expect } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { containsAlbum, invalidateAlbumEverywhere } from './albumCache'

const album = (id: number) => ({ id, title: 't', spotify_album_id: null })

describe('containsAlbum', () => {
  it('finds an album nested inside group-album responses', () => {
    const today = [{ id: 1, album_id: 7, album: album(7) }]
    expect(containsAlbum(today, 7)).toBe(true)
  })

  it('finds an album inside paginated wrappers', () => {
    expect(containsAlbum({ items: [{ album: album(7) }], total: 1 }, 7)).toBe(true)
  })

  it('ignores non-album objects that share the id', () => {
    // A group or user with id 7 must not count as album 7.
    expect(containsAlbum({ id: 7, name: 'group' }, 7)).toBe(false)
  })

  it('handles empty and primitive data', () => {
    expect(containsAlbum(undefined, 7)).toBe(false)
    expect(containsAlbum(null, 7)).toBe(false)
    expect(containsAlbum(42, 7)).toBe(false)
  })
})

describe('invalidateAlbumEverywhere', () => {
  it('invalidates the album detail and any query embedding the album, leaving others alone', async () => {
    const qc = new QueryClient()
    qc.setQueryData(['albums', 7], album(7))
    qc.setQueryData(['groups', 1, 'albums', 'today'], [{ id: 3, album: album(7) }])
    qc.setQueryData(['groups', 1, 'albums', 'history'], [{ id: 4, album: album(8) }])
    qc.setQueryData(['groups', 7], { id: 7, name: 'group' })

    await invalidateAlbumEverywhere(qc, 7)

    const stale = (key: unknown[]) => qc.getQueryState(key)?.isInvalidated
    expect(stale(['albums', 7])).toBe(true)
    expect(stale(['groups', 1, 'albums', 'today'])).toBe(true)
    expect(stale(['groups', 1, 'albums', 'history'])).toBe(false)
    expect(stale(['groups', 7])).toBe(false)
  })
})
