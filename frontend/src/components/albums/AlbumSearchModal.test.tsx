import { describe, expect, it, vi, beforeEach } from 'vitest'
import { screen, within } from '@testing-library/react'
import { renderWithProviders } from '../../test/renderWithProviders'
import type { AlbumSearchResult } from '../../services/albumSearchService'
import type { AlbumResponse, UserNominationResponse } from '../../types/album'
import AlbumSearchModal from './AlbumSearchModal'

const GROUP_ID = 10

vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: 1, username: 'me' }, isInitializing: false }),
}))

vi.mock('../../hooks/useGroups', () => ({
  useMyGroups: () => ({ data: [] }),
}))

const mockSearchResults = vi.fn<() => AlbumSearchResult[]>()
const mockNominations = vi.fn<() => UserNominationResponse[]>()
vi.mock('../../hooks/useAlbums', () => ({
  useAlbumSearch: () => ({
    data: { pages: [{ items: mockSearchResults(), total: mockSearchResults().length }] },
    isLoading: false,
    isFetching: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    fetchNextPage: vi.fn(),
    error: null,
  }),
  useMyNominations: () => ({ data: mockNominations(), isLoading: false }),
  useNominateAlbum: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useNominateFromPool: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock('./LibraryNominationPanel', () => ({ default: () => null }))

function storedAlbum(overrides: Partial<AlbumResponse>): AlbumResponse {
  return {
    id: 1,
    spotify_album_id: null,
    apple_music_album_id: null,
    youtube_music_id: null,
    artist_url: null,
    wikipedia_url: null,
    title: 'Stored',
    artist: 'Artist',
    release_date: null,
    cover_url: null,
    added_at: '2026-01-01T00:00:00Z',
    genres: [],
    ...overrides,
  }
}

function result(overrides: Partial<AlbumSearchResult>): AlbumSearchResult {
  return {
    album_id: null,
    spotify_album_id: null,
    apple_music_album_id: null,
    youtube_music_id: null,
    artist_url: null,
    title: 'Result',
    artist: 'Artist',
    release_date: null,
    cover_url: null,
    genres: [],
    ...overrides,
  }
}

function rowButton(title: string) {
  const row = screen.getByText(title).closest('.mantine-Group-root')!.parentElement as HTMLElement
  return within(row).getByRole('button')
}

describe('AlbumSearchModal already-nominated indicator', () => {
  beforeEach(() => {
    mockSearchResults.mockReturnValue([
      result({ title: 'Mine here', spotify_album_id: 'sp-mine' }),
      result({ title: 'Mine elsewhere', album_id: 2 }),
      result({ title: 'Fresh', spotify_album_id: 'sp-fresh' }),
    ])
    mockNominations.mockReturnValue([
      {
        album: storedAlbum({ id: 1, title: 'Stored 1', spotify_album_id: 'sp-mine' }),
        nominated_group_ids: [GROUP_ID],
      },
      { album: storedAlbum({ id: 2, title: 'Stored 2' }), nominated_group_ids: [99] },
    ])
  })

  it('marks search results already nominated to this group', () => {
    renderWithProviders(<AlbumSearchModal groupId={GROUP_ID} opened onClose={() => {}} />)

    const mine = rowButton('Mine here')
    expect(mine).toHaveTextContent('Nominated')
    expect(mine).toBeDisabled()
  })

  it('leaves albums nominated only to other groups, or not at all, nominatable', () => {
    renderWithProviders(<AlbumSearchModal groupId={GROUP_ID} opened onClose={() => {}} />)

    for (const title of ['Mine elsewhere', 'Fresh']) {
      const button = rowButton(title)
      expect(button).toHaveTextContent('Nominate')
      expect(button).toBeEnabled()
    }
  })
})
