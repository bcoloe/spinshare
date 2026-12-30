import { useInfiniteQuery } from '@tanstack/react-query'
import type { ActiveService } from '../context/PlayerContext'
import { usePlayer } from '../context/PlayerContext'
import { fetchLibraryAlbums } from '../services/appleMusicApiClient'
import { fetchSavedAlbums, type LibraryAlbumPage } from '../services/spotifyApiClient'
import { getSpotifyToken } from '../services/streamingService'

/**
 * Pages through the albums saved in the user's connected streaming library.
 *
 * Calls the service directly from the browser with the user's own token, so it
 * costs the backend nothing. Only runs once the chosen service is connected.
 */
export function useLibraryAlbums(service: ActiveService, enabled = true) {
  const { hasSpotify, hasAppleMusic, appleMusicDeveloperToken, appleMusicUserToken } = usePlayer()

  const ready =
    service === 'spotify'
      ? hasSpotify
      : hasAppleMusic && !!appleMusicDeveloperToken && !!appleMusicUserToken

  return useInfiniteQuery({
    queryKey: ['library', service, 'albums'],
    queryFn: async ({ pageParam }): Promise<LibraryAlbumPage> => {
      if (service === 'spotify') {
        return fetchSavedAlbums(await getSpotifyToken(), pageParam)
      }
      return fetchLibraryAlbums(appleMusicDeveloperToken!, appleMusicUserToken!, pageParam)
    },
    initialPageParam: 0,
    getNextPageParam: (lastPage) => lastPage.nextOffset ?? undefined,
    enabled: enabled && ready,
    // A library changes rarely; don't refetch every page each time the tab opens.
    staleTime: 5 * 60 * 1000,
  })
}
