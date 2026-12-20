import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '../../test/renderWithProviders'
import GroupAlbumHighlights from './GroupAlbumHighlights'
import type { GroupAlbumHighlight } from '../../types/group'

const mockUseHighlights = vi.fn()
vi.mock('../../hooks/useGroups', () => ({
  useGroupAlbumHighlights: () => mockUseHighlights(),
  useGroupMembers: () => ({ data: [{ user_id: 1, username: 'alice' }], isLoading: false }),
}))

const mockGetAllReviews = vi.fn()
vi.mock('../../services/albumService', () => ({
  albumService: { getAllReviews: (...args: unknown[]) => mockGetAllReviews(...args) },
}))

function album(id: number, overrides: Partial<GroupAlbumHighlight> = {}): GroupAlbumHighlight {
  return {
    album_id: id,
    title: `Album ${id}`,
    artist: 'Artist',
    cover_url: null,
    release_date: '1997-05',
    avg_rating: 9,
    median_rating: 9,
    review_count: 3,
    rating_spread: 0.5,
    min_rating: 8.5,
    max_rating: 9.5,
    nominators: ['alice'],
    nominators_hidden: false,
    ...overrides,
  }
}

describe('GroupAlbumHighlights', () => {
  beforeEach(() => {
    mockGetAllReviews.mockReset()
    mockUseHighlights.mockReturnValue({
      isLoading: false,
      data: {
        favorites: [album(1, { nominators: ['alice', 'bob'] })],
        least_favorites: [album(2, { avg_rating: 4, median_rating: 2.5 })],
        controversial: [album(3, { rating_spread: 3.74, min_rating: 1, max_rating: 10 })],
      },
    })
  })

  it('shows nominators when a favorite is selected', async () => {
    renderWithProviders(<GroupAlbumHighlights groupId={1} />)

    expect(screen.queryByText('Album 1')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Album 1 by Artist' }))

    expect(screen.getByText('Album 1')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'alice' })).toHaveAttribute('href', '/users/alice')
    expect(screen.getByRole('link', { name: 'bob' })).toBeInTheDocument()
  })

  it('shows the empty message for an empty list', async () => {
    mockUseHighlights.mockReturnValue({
      isLoading: false,
      data: { favorites: [], least_favorites: [], controversial: [] },
    })
    renderWithProviders(<GroupAlbumHighlights groupId={1} />)

    expect(screen.getByText('No albums averaging 8.0 or above yet.')).toBeInTheDocument()
  })

  it('ranks the Shit List by median', async () => {
    renderWithProviders(<GroupAlbumHighlights groupId={1} />)

    await userEvent.click(screen.getByText('💩 Shit List'))
    await userEvent.click(screen.getByRole('button', { name: 'Album 2 by Artist' }))

    expect(screen.getByText('Group median across 3 ratings (average 4)')).toBeInTheDocument()
    expect(screen.getAllByText('2.5').length).toBeGreaterThan(0)
  })

  it('withholds nominators the viewer can still guess', async () => {
    mockUseHighlights.mockReturnValue({
      isLoading: false,
      data: {
        favorites: [album(1, { nominators: [], nominators_hidden: true })],
        least_favorites: [],
        controversial: [],
      },
    })
    renderWithProviders(<GroupAlbumHighlights groupId={1} />)

    await userEvent.click(screen.getByRole('button', { name: 'Album 1 by Artist' }))

    expect(screen.getByText('Nominator hidden until you make your guess')).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'alice' })).toBeNull()
  })

  it('loads member reviews only once expanded', async () => {
    mockGetAllReviews.mockResolvedValue([
      { id: 1, album_id: 1, user_id: 1, username: 'alice', first_name: null, last_name: null, rating: 9, comment: null, is_draft: false, reviewed_at: '2026-12-01T00:00:00Z', updated_at: null },
      { id: 2, album_id: 1, user_id: 99, username: 'outsider', first_name: null, last_name: null, rating: 1, comment: null, is_draft: false, reviewed_at: '2026-12-01T00:00:00Z', updated_at: null },
    ])
    renderWithProviders(<GroupAlbumHighlights groupId={1} />)

    await userEvent.click(screen.getByRole('button', { name: 'Album 1 by Artist' }))
    expect(mockGetAllReviews).not.toHaveBeenCalled()

    await userEvent.click(screen.getByText('Show reviews (3)'))

    expect(mockGetAllReviews).toHaveBeenCalledWith(1, 1)
    expect(await screen.findByText('Hide reviews')).toBeInTheDocument()
    // alice also appears as the nominator link; the table adds a second mention.
    expect((await screen.findAllByText('alice')).length).toBe(2)
    expect(screen.queryByText('outsider')).toBeNull()
  })

  it('captions controversial albums with their spread and range', async () => {
    renderWithProviders(<GroupAlbumHighlights groupId={1} />)

    await userEvent.click(screen.getByText('🌶️ Controversial'))
    await userEvent.click(screen.getByRole('button', { name: 'Album 3 by Artist' }))

    expect(screen.getByText('3 ratings · ±3.7 · ranged 1–10')).toBeInTheDocument()
  })
})
