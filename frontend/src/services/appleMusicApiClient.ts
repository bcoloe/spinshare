import type { UnifiedTrack } from '../context/PlayerContext'
import type { AlbumSearchResult } from './albumSearchService'
import type { LibraryAlbumPage } from './spotifyApiClient'

export async function fetchAppleMusicAlbumTracks(
  developerToken: string,
  albumId: string,
  storefront = 'us',
): Promise<UnifiedTrack[]> {
  const resp = await fetch(
    `https://api.music.apple.com/v1/catalog/${storefront}/albums/${albumId}/tracks`,
    { headers: { Authorization: `Bearer ${developerToken}` } },
  )
  if (!resp.ok) throw new Error(`Apple Music API error: ${resp.status}`)
  const data = await resp.json()
  return (data.data ?? []).map((song: {
    id: string
    attributes: { name: string; trackNumber: number; durationInMillis: number; artistName: string }
  }) => ({
    id: song.id,
    name: song.attributes.name,
    trackNumber: song.attributes.trackNumber,
    durationMs: song.attributes.durationInMillis,
    artist: song.attributes.artistName,
  }))
}

export interface AppleMusicPlaylist {
  id: string
  name: string
  imageUrl: string | null
}

export async function fetchAppleMusicUserPlaylists(
  developerToken: string,
  userToken: string,
): Promise<AppleMusicPlaylist[]> {
  const resp = await fetch('https://api.music.apple.com/v1/me/library/playlists?limit=100', {
    headers: {
      Authorization: `Bearer ${developerToken}`,
      'Music-User-Token': userToken,
    },
  })
  if (!resp.ok) throw new Error(`Apple Music API error: ${resp.status}`)
  const data = await resp.json()
  return (data.data ?? []).map((p: {
    id: string
    attributes: { name: string; artwork?: { url?: string } }
  }) => ({
    id: p.id,
    name: p.attributes.name,
    imageUrl: p.attributes.artwork?.url
      ? p.attributes.artwork.url.replace('{w}', '40').replace('{h}', '40')
      : null,
  }))
}

export async function addSongsToAppleMusicPlaylist(
  playlistId: string,
  songIds: string[],
  developerToken: string,
  userToken: string,
): Promise<void> {
  const resp = await fetch(
    `https://api.music.apple.com/v1/me/library/playlists/${playlistId}/tracks`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${developerToken}`,
        'Music-User-Token': userToken,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        data: songIds.map((id) => ({ id, type: 'songs' })),
      }),
    },
  )
  if (!resp.ok) throw new Error(`Apple Music API error: ${resp.status}`)
}

const LIBRARY_ALBUMS_PAGE_SIZE = 100

interface AppleLibraryAlbum {
  attributes?: {
    name: string
    artistName: string
    releaseDate?: string
    artwork?: { url?: string }
    genreNames?: string[]
  }
  relationships?: { catalog?: { data?: Array<{ id: string }> } }
}

// One page of the user's Apple Music library albums, shaped like an album
// search result. Library albums have library-scoped ids; SpinShare stores
// catalog ids, so the catalog relationship is included and albums with no
// catalog match (personal uploads, removed releases) are skipped.
export async function fetchLibraryAlbums(
  developerToken: string,
  userToken: string,
  offset = 0,
): Promise<LibraryAlbumPage> {
  const params = new URLSearchParams({
    include: 'catalog',
    limit: String(LIBRARY_ALBUMS_PAGE_SIZE),
    offset: String(offset),
  })
  const resp = await fetch(`https://api.music.apple.com/v1/me/library/albums?${params}`, {
    headers: {
      Authorization: `Bearer ${developerToken}`,
      'Music-User-Token': userToken,
    },
  })
  if (!resp.ok) throw new Error(`Apple Music API error: ${resp.status}`)
  const data: { data?: AppleLibraryAlbum[]; next?: string; meta?: { total?: number } } = await resp.json()
  const raw = data.data ?? []
  const items: AlbumSearchResult[] = []
  for (const album of raw) {
    const catalogId = album.relationships?.catalog?.data?.[0]?.id
    const attrs = album.attributes
    if (!catalogId || !attrs) continue
    items.push({
      album_id: null,
      spotify_album_id: null,
      apple_music_album_id: catalogId,
      youtube_music_id: null,
      artist_url: null,
      title: attrs.name,
      artist: attrs.artistName,
      release_date: attrs.releaseDate ?? null,
      cover_url: attrs.artwork?.url?.replace('{w}', '300').replace('{h}', '300') ?? null,
      genres: attrs.genreNames ?? [],
    })
  }
  return {
    items,
    nextOffset: data.next ? offset + raw.length : null,
    total: data.meta?.total ?? offset + raw.length,
  }
}
