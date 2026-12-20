import { useState } from 'react'
import { SegmentedControl, Stack, Text } from '@mantine/core'
import AlbumCoverGrid, { type AlbumCoverItem } from '../profile/AlbumCoverGrid'
import HighlightReviews from './HighlightReviews'
import { useGroupAlbumHighlights } from '../../hooks/useGroups'
import type { GroupAlbumHighlight, GroupAlbumHighlightsResponse } from '../../types/group'

type HighlightKey = keyof GroupAlbumHighlightsResponse

interface HighlightView {
  label: string
  description: string
  emptyMessage: string
}

const VIEWS: Record<HighlightKey, HighlightView> = {
  favorites: {
    label: '🤩 Favorites',
    description: 'Albums the group loved: averaging 8.0 or higher.',
    emptyMessage: 'No albums averaging 8.0 or above yet.',
  },
  least_favorites: {
    label: '💩 Shit List',
    description: 'Albums the group panned: median rating of 6.0 or lower.',
    emptyMessage: 'Nothing the group has panned yet.',
  },
  controversial: {
    label: '🌶️ Controversial',
    description: 'Albums that split the group: ratings typically 2+ points from the average.',
    emptyMessage: 'Nothing has split the group yet.',
  },
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`
}

function captionFor(album: GroupAlbumHighlight, view: HighlightKey): string {
  const ratings = plural(album.review_count, 'rating')
  switch (view) {
    case 'controversial':
      return `${ratings} · ±${album.rating_spread.toFixed(1)} · ranged ${album.min_rating}–${album.max_rating}`
    case 'least_favorites':
      return `Group median across ${ratings} (average ${album.avg_rating})`
    default:
      return `Group average across ${ratings}`
  }
}

function toCoverItem(album: GroupAlbumHighlight, view: HighlightKey): AlbumCoverItem {
  return {
    album_id: album.album_id,
    cover_url: album.cover_url,
    title: album.title,
    artist: album.artist,
    release_date: album.release_date,
    // The Shit List ranks by median, so that's the score it shows.
    rating: view === 'least_favorites' ? album.median_rating : album.avg_rating,
    nominators: album.nominators,
    nominatorsHidden: album.nominators_hidden,
    caption: captionFor(album, view),
  }
}

interface Props {
  groupId: number
}

/** Group-wide favorite, least favorite, and most divisive albums as cover grids. */
export default function GroupAlbumHighlights({ groupId }: Props) {
  const [view, setView] = useState<HighlightKey>('favorites')
  const { data, isLoading } = useGroupAlbumHighlights(groupId)
  const albums = data?.[view] ?? []
  const items = albums.map((a) => toCoverItem(a, view))

  return (
    <Stack gap="sm">
      <SegmentedControl
        value={view}
        onChange={(v) => setView(v as HighlightKey)}
        data={(Object.keys(VIEWS) as HighlightKey[]).map((k) => ({ value: k, label: VIEWS[k].label }))}
        fullWidth
      />
      <Text size="xs" c="dimmed">{VIEWS[view].description} Tap an album for its nominator and reviews.</Text>
      {/* Keyed by view so a selected album doesn't carry across lists. */}
      <AlbumCoverGrid
        key={view}
        items={items}
        isLoading={isLoading}
        emptyMessage={VIEWS[view].emptyMessage}
        renderDetailFooter={(item) => (
          <HighlightReviews
            key={item.album_id}
            albumId={item.album_id}
            groupId={groupId}
            reviewCount={albums.find((a) => a.album_id === item.album_id)?.review_count ?? 0}
          />
        )}
      />
    </Stack>
  )
}
