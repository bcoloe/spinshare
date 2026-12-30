import { useEffect, useRef, useState } from 'react'
import { Anchor, Loader, SegmentedControl, Skeleton, Stack, Switch, Text, TextInput } from '@mantine/core'
import { Link } from 'react-router-dom'
import { usePlayer, type ActiveService } from '../../context/PlayerContext'
import { useLibraryAlbums } from '../../hooks/useLibraryAlbums'
import type { AlbumSearchResult } from '../../services/albumSearchService'
import { filterLibrary } from '../../utils/libraryView'
import NominateRow from './NominateRow'

// Services can't search a library, so while a filter is typed keep paging
// until the whole library is loaded, up to this many albums.
const FILTER_LOAD_CAP = 2000

const SERVICE_LABELS: Record<ActiveService, string> = {
  spotify: 'Spotify',
  apple_music: 'Apple Music',
}

interface Props {
  active: boolean
  canNominate: boolean
  nominatePending: boolean
  isAlreadyNominated: (album: AlbumSearchResult) => boolean
  onNominate: (album: AlbumSearchResult) => void
}

/** "My library" tab of the nominate modal: browse saved albums in a connected service. */
export default function LibraryNominationPanel({
  active,
  canNominate,
  nominatePending,
  isAlreadyNominated,
  onNominate,
}: Props) {
  const { hasSpotify, hasAppleMusic, preferredService } = usePlayer()
  const connected: ActiveService[] = [
    ...(hasSpotify ? (['spotify'] as const) : []),
    ...(hasAppleMusic ? (['apple_music'] as const) : []),
  ]

  const [picked, setPicked] = useState<ActiveService | null>(null)
  const service: ActiveService | undefined =
    picked && connected.includes(picked)
      ? picked
      : connected.includes(preferredService)
      ? preferredService
      : connected[0]

  const [filter, setFilter] = useState('')
  const [hideNominated, setHideNominated] = useState(false)

  const {
    data,
    isLoading,
    isFetchingNextPage,
    hasNextPage,
    fetchNextPage,
    error,
  } = useLibraryAlbums(service ?? 'spotify', active && service !== undefined)

  const albums = data?.pages.flatMap((p) => p.items) ?? []
  const q = filter.trim()
  const visible = filterLibrary(albums, {
    query: q,
    hideNominated: hideNominated && canNominate,
    isNominated: isAlreadyNominated,
  })

  useEffect(() => {
    if (q && hasNextPage && !isFetchingNextPage && albums.length < FILTER_LOAD_CAP) fetchNextPage()
  }, [q, hasNextPage, isFetchingNextPage, albums.length, fetchNextPage])

  const scrollContainerRef = useRef<HTMLDivElement>(null)
  const sentinelRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const sentinel = sentinelRef.current
    const container = scrollContainerRef.current
    if (!sentinel || !container || !hasNextPage) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !isFetchingNextPage) fetchNextPage()
      },
      { root: container, threshold: 0 },
    )
    observer.observe(sentinel)
    return () => observer.disconnect()
  }, [hasNextPage, isFetchingNextPage, fetchNextPage])

  if (!service) {
    return (
      <Text size="sm" c="dimmed">
        Connect Spotify or Apple Music on your{' '}
        <Anchor component={Link} to="/profile" size="sm">profile</Anchor>{' '}
        to nominate from your library.
      </Text>
    )
  }

  return (
    <Stack gap="md">
      {connected.length > 1 && (
        <SegmentedControl
          size="xs"
          value={service}
          onChange={(v) => setPicked(v as ActiveService)}
          data={connected.map((s) => ({ value: s, label: SERVICE_LABELS[s] }))}
        />
      )}
      <TextInput
        placeholder="Filter by album or artist…"
        value={filter}
        onChange={(e) => setFilter(e.currentTarget.value)}
        rightSection={q && isFetchingNextPage ? <Loader size="xs" /> : null}
      />
      {canNominate && (
        <Switch
          size="xs"
          label="Hide albums already nominated to this group"
          checked={hideNominated}
          onChange={(e) => setHideNominated(e.currentTarget.checked)}
        />
      )}
      {isLoading ? (
        <Stack gap="xs">
          {Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} h={52} radius="sm" />)}
        </Stack>
      ) : error ? (
        <Text size="sm" c="red.4">
          Could not load your {SERVICE_LABELS[service]} library
          {error instanceof Error ? `: ${error.message}` : ''}
        </Text>
      ) : visible.length === 0 ? (
        <Text size="sm" c="dimmed">
          {albums.length === 0
            ? `No saved albums in your ${SERVICE_LABELS[service]} library.`
            : q
            ? 'No albums in your library match your filter.'
            : 'Every album in your library is already nominated to this group.'}
        </Text>
      ) : (
        <div ref={scrollContainerRef} style={{ maxHeight: 340, overflowY: 'auto' }}>
          <Stack gap="md">
            {visible.map((album) => (
              <NominateRow
                key={album.spotify_album_id ?? album.apple_music_album_id}
                title={album.title}
                artist={album.artist}
                coverUrl={album.cover_url}
                nominated={isAlreadyNominated(album)}
                disabled={!canNominate}
                loading={nominatePending}
                onNominate={() => onNominate(album)}
              />
            ))}
            {hasNextPage && <div ref={sentinelRef} style={{ height: 1 }} />}
            {isFetchingNextPage && <Loader size="xs" mx="auto" display="block" />}
          </Stack>
        </div>
      )}
    </Stack>
  )
}
