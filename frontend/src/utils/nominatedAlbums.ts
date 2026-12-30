import type { AlbumResponse, UserNominationResponse } from '../types/album'
import type { AlbumSearchResult } from '../services/albumSearchService'

type AlbumLike = AlbumResponse | AlbumSearchResult

/**
 * Every identity an album can be recognised by: its SpinShare id plus each
 * streaming-service id. Search results for albums not yet in the database
 * carry no SpinShare id, so matching on service ids is what lets a fresh
 * search recognise an album the user already nominated.
 */
export function albumIdentityKeys(album: AlbumLike): string[] {
  const dbId = 'album_id' in album ? album.album_id : album.id
  const keys: string[] = []
  if (dbId != null) keys.push(`db:${dbId}`)
  if (album.spotify_album_id) keys.push(`spotify:${album.spotify_album_id}`)
  if (album.apple_music_album_id) keys.push(`apple:${album.apple_music_album_id}`)
  if (album.youtube_music_id) keys.push(`ytm:${album.youtube_music_id}`)
  return keys
}

/** Identity keys of every album the user has nominated to the given group. */
export function nominatedKeysForGroup(
  nominations: UserNominationResponse[],
  groupId: number | undefined,
): Set<string> {
  const keys = new Set<string>()
  if (groupId === undefined) return keys
  for (const { album, nominated_group_ids } of nominations) {
    if (nominated_group_ids.includes(groupId)) {
      for (const key of albumIdentityKeys(album)) keys.add(key)
    }
  }
  return keys
}

export function matchesAnyKey(keys: Set<string>, album: AlbumLike): boolean {
  return albumIdentityKeys(album).some((key) => keys.has(key))
}
