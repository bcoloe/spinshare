import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/renderWithProviders'
import type { AlbumSearchResult } from '../../services/albumSearchService'
import LibraryNominationPanel from './LibraryNominationPanel'

const mockPlayer = vi.fn()
vi.mock('../../context/PlayerContext', () => ({
  usePlayer: () => mockPlayer(),
}))

const mockUseLibraryAlbums = vi.fn()
vi.mock('../../hooks/useLibraryAlbums', () => ({
  useLibraryAlbums: (...args: unknown[]) => mockUseLibraryAlbums(...args),
}))

function album(title: string, spotifyId: string): AlbumSearchResult {
  return {
    album_id: null,
    spotify_album_id: spotifyId,
    apple_music_album_id: null,
    youtube_music_id: null,
    artist_url: null,
    title,
    artist: 'Artist',
    release_date: null,
    cover_url: null,
    genres: [],
  }
}

function libraryResult(items: AlbumSearchResult[]) {
  return {
    data: { pages: [{ items, nextOffset: null, total: items.length }] },
    isLoading: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    fetchNextPage: vi.fn(),
    error: null,
  }
}

function renderPanel(overrides: Partial<Parameters<typeof LibraryNominationPanel>[0]> = {}) {
  const props = {
    active: true,
    canNominate: true,
    nominatePending: false,
    isAlreadyNominated: () => false,
    onNominate: vi.fn(),
    ...overrides,
  }
  renderWithProviders(<LibraryNominationPanel {...props} />)
  return props
}

function rowButton(title: string) {
  const row = screen.getByText(title).closest('.mantine-Group-root')!.parentElement as HTMLElement
  return within(row).getByRole('button')
}

describe('LibraryNominationPanel', () => {
  beforeEach(() => {
    mockPlayer.mockReturnValue({ hasSpotify: true, hasAppleMusic: false, preferredService: 'apple_music' })
    mockUseLibraryAlbums.mockReturnValue(
      libraryResult([album('Blue Train', 'sp1'), album('Kind of Blue', 'sp2')]),
    )
  })

  it('prompts to connect a service when none is connected', () => {
    mockPlayer.mockReturnValue({ hasSpotify: false, hasAppleMusic: false, preferredService: 'spotify' })
    renderPanel()
    expect(screen.getByText(/to nominate from your library/)).toBeInTheDocument()
    expect(mockUseLibraryAlbums).toHaveBeenCalledWith('spotify', false)
  })

  it('falls back to the connected service when the preferred one is not connected', () => {
    renderPanel()
    expect(mockUseLibraryAlbums).toHaveBeenCalledWith('spotify', true)
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
  })

  it('does not fetch while the tab is inactive', () => {
    renderPanel({ active: false })
    expect(mockUseLibraryAlbums).toHaveBeenCalledWith('spotify', false)
  })

  it('offers a service switch when both are connected', () => {
    mockPlayer.mockReturnValue({ hasSpotify: true, hasAppleMusic: true, preferredService: 'apple_music' })
    renderPanel()
    expect(mockUseLibraryAlbums).toHaveBeenLastCalledWith('apple_music', true)
    fireEvent.click(screen.getByText('Spotify'))
    expect(mockUseLibraryAlbums).toHaveBeenLastCalledWith('spotify', true)
  })

  it('nominates a library album and marks already-nominated ones', () => {
    const props = renderPanel({ isAlreadyNominated: (a) => a.spotify_album_id === 'sp1' })

    expect(rowButton('Blue Train')).toHaveTextContent('Nominated')
    expect(rowButton('Blue Train')).toBeDisabled()

    fireEvent.click(rowButton('Kind of Blue'))
    expect(props.onNominate).toHaveBeenCalledWith(expect.objectContaining({ spotify_album_id: 'sp2' }))
  })

  it('filters loaded albums by title or artist', () => {
    renderPanel()
    fireEvent.change(screen.getByPlaceholderText(/Filter by album or artist/), {
      target: { value: 'kind' },
    })
    expect(screen.queryByText('Blue Train')).not.toBeInTheDocument()
    expect(screen.getByText('Kind of Blue')).toBeInTheDocument()
  })

  it('hides already-nominated albums when the switch is on', () => {
    renderPanel({ isAlreadyNominated: (a) => a.spotify_album_id === 'sp1' })
    expect(screen.getByText('Blue Train')).toBeInTheDocument()

    fireEvent.click(screen.getByLabelText('Hide albums already nominated to this group'))

    expect(screen.queryByText('Blue Train')).not.toBeInTheDocument()
    expect(screen.getByText('Kind of Blue')).toBeInTheDocument()
  })

  it('omits the hide-nominated switch when no group is chosen', () => {
    renderPanel({ canNominate: false })
    expect(screen.queryByLabelText('Hide albums already nominated to this group')).not.toBeInTheDocument()
  })

  it('shows the error when the library fails to load', () => {
    mockUseLibraryAlbums.mockReturnValue({ ...libraryResult([]), data: undefined, error: new Error('boom') })
    renderPanel()
    expect(screen.getByText(/Could not load your Spotify library: boom/)).toBeInTheDocument()
  })
})
