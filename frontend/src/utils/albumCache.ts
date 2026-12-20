import type { QueryClient } from '@tanstack/react-query'

// An album is embedded in many responses — today's spin, catch-up, history,
// nominations, search, artist pages — each cached under its own key. Rather
// than keep a list of those keys in sync with every new endpoint, find the
// queries whose cached data actually holds the album and invalidate those.

/** Album-shaped: carries the album's link columns, not just a matching `id`. */
function isAlbum(value: object, albumId: number): boolean {
  return (value as { id?: unknown }).id === albumId && 'spotify_album_id' in value
}

export function containsAlbum(data: unknown, albumId: number): boolean {
  if (data === null || typeof data !== 'object') return false
  if (Array.isArray(data)) return data.some((item) => containsAlbum(item, albumId))
  if (isAlbum(data, albumId)) return true
  return Object.values(data).some((v) => containsAlbum(v, albumId))
}

/**
 * Invalidate every cached query holding this album. Active queries refetch
 * and the returned promise waits for them, so callers can close a dialog
 * knowing the page already shows the new data.
 */
export function invalidateAlbumEverywhere(qc: QueryClient, albumId: number): Promise<void> {
  return qc.invalidateQueries({
    predicate: (query) => {
      const key = query.queryKey
      if (key[0] === 'albums' && key[1] === albumId) return true
      return containsAlbum(query.state.data, albumId)
    },
  })
}
