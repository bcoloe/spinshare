import { describe, it, expect, vi, beforeEach } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '../../test/renderWithProviders'
import ReviewHistory from './ReviewHistory'
import type { CheckGuessResponse, GroupAlbumResponse, ReviewResponse } from '../../types/album'
import type { GroupMemberResponse } from '../../types/group'

const VIEWER_ID = 1

vi.mock('../../hooks/useAuth', () => ({
  useAuth: () => ({ user: { id: VIEWER_ID } }),
}))

vi.mock('../../hooks/useDailySpin', () => ({
  useCheckGuess: () => ({ mutateAsync: vi.fn(), isPending: false }),
  useGuessOptions: () => ({ data: undefined, isLoading: false }),
  useUpdateReview: () => ({ mutateAsync: vi.fn(), isPending: false }),
}))

vi.mock('../../context/UnseenReviewsContext', () => ({
  useUnseenReviews: () => ({ isUnseen: () => false, markSeen: vi.fn() }),
}))

const mockGetMyReviews = vi.fn()
const mockGetMyGuesses = vi.fn()
vi.mock('../../services/albumService', () => ({
  albumService: {
    getMyReviewsForGroup: () => mockGetMyReviews(),
    getMyGuessesForGroup: () => mockGetMyGuesses(),
    getAllReviews: () => Promise.resolve([]),
  },
}))

// The inline review form has its own suite; a stub keeps these tests on the row.
// Its submit mimics the real form: the saved review refreshes the member's
// reviews (moving the album out of the pending list) before onSubmitted runs.
vi.mock('../spin/ReviewAndGuessForm', async () => {
  const { useQueryClient } = await import('@tanstack/react-query')
  return {
    default: function ReviewFormStub({ onSubmitted }: { onSubmitted?: (s: { isFirstReview: boolean }) => void }) {
      const qc = useQueryClient()
      return (
        <div>
          Review form
          <button
            onClick={async () => {
              await qc.invalidateQueries({ queryKey: ['groups', 1, 'reviews', 'me'] })
              onSubmitted?.({ isFirstReview: false })
            }}
          >
            Stub submit
          </button>
        </div>
      )
    },
  }
})

vi.mock('../../services/statsService', () => ({
  statsService: { getAlbumGuessStats: () => Promise.resolve(undefined) },
}))

const MEMBERS: GroupMemberResponse[] = [
  { user_id: VIEWER_ID, username: 'viewer' },
  { user_id: 2, username: 'kate' },
  { user_id: 3, username: 'alex' },
  { user_id: 4, username: 'sam' },
].map((m) => ({
  ...m,
  role: 'member',
  joined_at: '2026-01-01T00:00:00Z',
  first_name: null,
  last_name: null,
  name_is_public: false,
}))

function groupAlbum(id: number, title: string, nominators: number[]): GroupAlbumResponse {
  return {
    id,
    group_id: 1,
    album_id: id * 10,
    added_by: nominators[0],
    status: 'reviewed',
    added_at: '2026-01-01T00:00:00Z',
    selected_date: '2026-01-02T00:00:00Z',
    dealt_at: null,
    album: {
      id: id * 10,
      spotify_album_id: null,
      apple_music_album_id: null,
      youtube_music_id: null,
      artist_url: null,
      wikipedia_url: null,
      title,
      artist: 'Artist',
      release_date: null,
      cover_url: null,
      added_at: '2026-01-01T00:00:00Z',
      genres: [],
    },
    nomination_count: nominators.length,
    nominator_user_ids: nominators,
    avg_rating: 7,
    review_count: 1,
    is_priority_pick: false,
  }
}

function review(ga: GroupAlbumResponse): ReviewResponse {
  return {
    id: ga.id,
    album_id: ga.album_id,
    user_id: VIEWER_ID,
    rating: 8,
    comment: null,
    is_draft: false,
    reviewed_at: '2026-01-03T00:00:00Z',
    updated_at: null,
    is_first_review: false,
  }
}

function guess(ga: GroupAlbumResponse): CheckGuessResponse {
  return {
    guess: {
      id: ga.id,
      group_album_id: ga.id,
      guessing_user_id: VIEWER_ID,
      guessed_user_id: 2,
      correct: true,
      created_at: '2026-01-03T00:00:00Z',
    },
    correct: true,
    nominator_user_ids: ga.nominator_user_ids,
    nominator_usernames: [],
    is_chaos_selection: false,
    guessed_username: 'kate',
  }
}

// kate + alex co-nominated the guessed album; sam alone nominated the unguessed one
const GUESSED = groupAlbum(1, 'Guessed Album', [2, 3])
const UNGUESSED = groupAlbum(2, 'Unguessed Album', [4])

function renderHistory(allowGuessing = true) {
  return renderWithProviders(
    <ReviewHistory
      groupId={1}
      albums={[GUESSED, UNGUESSED]}
      members={MEMBERS}
      isLoading={false}
      allowGuessing={allowGuessing}
    />,
  )
}

describe('ReviewHistory nominators', () => {
  beforeEach(() => {
    mockGetMyReviews.mockResolvedValue([review(GUESSED), review(UNGUESSED)])
    mockGetMyGuesses.mockResolvedValue([guess(GUESSED)])
  })

  it('reveals co-nominators only on albums the viewer has guessed', async () => {
    renderHistory()
    expect(await screen.findByRole('button', { name: 'Nominated by alex, kate' })).toBeInTheDocument()
    expect(screen.getByText('Guess?')).toBeInTheDocument()
    expect(screen.queryByText('sam')).not.toBeInTheDocument()
  })

  it('matches the filter on revealed nominators', async () => {
    renderHistory()
    await userEvent.type(await screen.findByPlaceholderText(/nominator/), 'kate')
    expect(screen.getByText('Guessed Album')).toBeInTheDocument()
    expect(screen.queryByText('Unguessed Album')).not.toBeInTheDocument()
  })

  it('never matches the filter on nominators of an unguessed album', async () => {
    renderHistory()
    await userEvent.type(await screen.findByPlaceholderText(/nominator/), 'sam')
    expect(screen.queryByText('Unguessed Album')).not.toBeInTheDocument()
    expect(screen.queryByText('Guessed Album')).not.toBeInTheDocument()
  })

  it('reveals every album’s nominators when guessing is off', async () => {
    renderHistory(false)
    expect(await screen.findByText('sam')).toBeInTheDocument()
    await userEvent.type(screen.getByPlaceholderText(/nominator/), 'sam')
    expect(screen.getByText('Unguessed Album')).toBeInTheDocument()
  })
})

describe('ReviewHistory priority picks', () => {
  beforeEach(() => {
    mockGetMyReviews.mockResolvedValue([review(GUESSED), review(UNGUESSED)])
    mockGetMyGuesses.mockResolvedValue([guess(GUESSED)])
  })

  it('marks only albums drawn from a priority pick', async () => {
    renderWithProviders(
      <ReviewHistory
        groupId={1}
        albums={[{ ...GUESSED, is_priority_pick: true }, UNGUESSED]}
        members={MEMBERS}
        isLoading={false}
      />,
    )
    await screen.findByText('Guessed Album')
    expect(screen.getAllByRole('img', { name: 'Priority pick' })).toHaveLength(1)
  })
})

describe('ReviewHistory deep-linked focus', () => {
  beforeEach(() => {
    mockGetMyReviews.mockResolvedValue([review(GUESSED), review(UNGUESSED)])
    mockGetMyGuesses.mockResolvedValue([guess(GUESSED)])
  })

  it('opens the focused album and reports when its drawer is closed', async () => {
    const onCloseReview = vi.fn()
    renderWithProviders(
      <ReviewHistory
        groupId={1}
        albums={[GUESSED, UNGUESSED]}
        members={MEMBERS}
        isLoading={false}
        focusAlbumId={GUESSED.album_id}
        onCloseReview={onCloseReview}
      />,
    )
    const drawer = await screen.findByRole('dialog')
    expect(drawer).toHaveTextContent('View album page')
    expect(onCloseReview).not.toHaveBeenCalled()

    await userEvent.keyboard('{Escape}')
    expect(onCloseReview).toHaveBeenCalledTimes(1)
  })
})

describe('ReviewHistory service links', () => {
  const LINKED = {
    ...GUESSED,
    album: { ...GUESSED.album, apple_music_album_id: '123', wikipedia_url: 'https://en.wikipedia.org/wiki/Guessed' },
  }

  beforeEach(() => {
    mockGetMyGuesses.mockResolvedValue([])
  })

  it('shows the album’s service links in the review drawer', async () => {
    mockGetMyReviews.mockResolvedValue([review(LINKED)])
    renderWithProviders(
      <ReviewHistory
        groupId={1}
        albums={[LINKED]}
        members={MEMBERS}
        isLoading={false}
        focusAlbumId={LINKED.album_id}
      />,
    )
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByRole('link', { name: 'Apple Music' })).toHaveAttribute(
      'href',
      'https://music.apple.com/album/123',
    )
    expect(within(drawer).getByRole('link', { name: 'Wikipedia' })).toHaveAttribute(
      'href',
      'https://en.wikipedia.org/wiki/Guessed',
    )
    expect(within(drawer).getByRole('button', { name: 'Report link issue' })).toBeInTheDocument()
  })

  it('keeps the drawer open when Escape closes the link report modal', async () => {
    mockGetMyReviews.mockResolvedValue([review(LINKED)])
    const onCloseReview = vi.fn()
    renderWithProviders(
      <ReviewHistory
        groupId={1}
        albums={[LINKED]}
        members={MEMBERS}
        isLoading={false}
        focusAlbumId={LINKED.album_id}
        onCloseReview={onCloseReview}
      />,
    )
    const drawer = await screen.findByRole('dialog')
    await userEvent.click(within(drawer).getByRole('button', { name: 'Report link issue' }))
    expect(await screen.findByText('Report a bad link')).toBeInTheDocument()

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByText('Report a bad link')).not.toBeInTheDocument())
    expect(onCloseReview).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog')).toHaveTextContent('View album page')
  })

  it('shows the album’s service links when an unreviewed row is expanded', async () => {
    mockGetMyReviews.mockResolvedValue([])
    renderWithProviders(
      <ReviewHistory groupId={1} albums={[LINKED]} members={MEMBERS} isLoading={false} />,
    )
    expect(screen.queryByRole('link', { name: 'Apple Music' })).not.toBeInTheDocument()
    await userEvent.click(await screen.findByText('Review Now'))
    expect(screen.getByText('Review form')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Apple Music' })).toHaveAttribute(
      'href',
      'https://music.apple.com/album/123',
    )
    expect(screen.getByRole('button', { name: 'Report link issue' })).toBeInTheDocument()
  })
})

describe('ReviewHistory genres', () => {
  const ROCK = { ...GUESSED, album: { ...GUESSED.album, genres: ['rock', 'indie', 'pop', 'shoegaze'] } }
  const JAZZ = { ...UNGUESSED, album: { ...UNGUESSED.album, genres: ['jazz'] } }

  beforeEach(() => {
    mockGetMyReviews.mockResolvedValue([review(GUESSED), review(UNGUESSED)])
    mockGetMyGuesses.mockResolvedValue([guess(GUESSED)])
  })

  function renderGenres(albums: GroupAlbumResponse[]) {
    return renderWithProviders(
      <ReviewHistory groupId={1} albums={albums} members={MEMBERS} isLoading={false} />,
    )
  }

  it('shows a few genres on each card and summarises the rest', async () => {
    renderGenres([ROCK, JAZZ])
    await screen.findByText('Guessed Album')
    // The genre filter's options may also be in the DOM, so match only badges
    const badge = { selector: '.mantine-Badge-label' }
    expect(screen.getByText('rock', badge)).toBeInTheDocument()
    expect(screen.getByText('pop', badge)).toBeInTheDocument()
    expect(screen.getByText('jazz', badge)).toBeInTheDocument()
    expect(screen.queryByText('shoegaze', badge)).not.toBeInTheDocument()
    expect(screen.getByText('+1')).toBeInTheDocument()
  })

  it('offers only genres present in the history, sorted', async () => {
    renderGenres([ROCK, JAZZ])
    await userEvent.click(await screen.findByRole('button', { name: 'Filter by genre' }))
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(options).toEqual(['indie', 'jazz', 'pop', 'rock', 'shoegaze'])
  })

  it('filters reviewed albums to the selected genres', async () => {
    renderGenres([ROCK, JAZZ])
    await userEvent.click(await screen.findByRole('button', { name: 'Filter by genre' }))
    await userEvent.click(await screen.findByRole('option', { name: 'jazz' }))
    expect(screen.getByText('Unguessed Album')).toBeInTheDocument()
    expect(screen.queryByText('Guessed Album')).not.toBeInTheDocument()

    await userEvent.click(await screen.findByRole('option', { name: 'shoegaze' }))
    expect(screen.getByText('Guessed Album')).toBeInTheDocument()
    expect(screen.getByText('Unguessed Album')).toBeInTheDocument()
  })

  it('combines the genre filter with the text filter', async () => {
    renderGenres([ROCK, JAZZ])
    await userEvent.click(await screen.findByRole('button', { name: 'Filter by genre' }))
    await userEvent.click(await screen.findByRole('option', { name: 'rock' }))
    await userEvent.type(screen.getByPlaceholderText(/nominator/), 'Unguessed')
    expect(screen.queryByText('Guessed Album')).not.toBeInTheDocument()
    expect(screen.queryByText('Unguessed Album')).not.toBeInTheDocument()
  })

  it('opens a deep-linked album even when the genre filter hides it', async () => {
    const view = renderGenres([ROCK, JAZZ])
    await userEvent.click(await screen.findByRole('button', { name: 'Filter by genre' }))
    await userEvent.click(await screen.findByRole('option', { name: 'jazz' }))
    expect(screen.queryByText('Guessed Album')).not.toBeInTheDocument()

    view.rerender(
      <ReviewHistory groupId={1} albums={[ROCK, JAZZ]} members={MEMBERS} isLoading={false} focusAlbumId={ROCK.album_id} />,
    )
    const drawer = await screen.findByRole('dialog')
    expect(drawer).toHaveTextContent('Guessed Album')
    expect(drawer).toHaveTextContent('View album page')
  })

  it('clears the genre filter when switching to another group', async () => {
    const view = renderGenres([ROCK, JAZZ])
    await userEvent.click(await screen.findByRole('button', { name: 'Filter by genre' }))
    await userEvent.click(await screen.findByRole('option', { name: 'jazz' }))
    expect(screen.queryByText('Guessed Album')).not.toBeInTheDocument()

    view.rerender(
      <ReviewHistory groupId={2} albums={[ROCK, JAZZ]} members={MEMBERS} isLoading={false} />,
    )
    expect(await screen.findByText('Guessed Album')).toBeInTheDocument()
    expect(screen.getByText('Unguessed Album')).toBeInTheDocument()
  })

  it('hides the genre filter when no reviewed album has genres', async () => {
    renderGenres([GUESSED, UNGUESSED])
    await screen.findByText('Guessed Album')
    expect(screen.queryByRole('button', { name: 'Filter by genre' })).not.toBeInTheDocument()
  })
})

describe('ReviewHistory genre filter control', () => {
  const ROCK = { ...GUESSED, album: { ...GUESSED.album, genres: ['rock', 'indie'] } }
  const JAZZ = { ...UNGUESSED, album: { ...UNGUESSED.album, genres: ['jazz'] } }

  beforeEach(() => {
    mockGetMyReviews.mockResolvedValue([review(GUESSED), review(UNGUESSED)])
    mockGetMyGuesses.mockResolvedValue([guess(GUESSED)])
  })

  it('summarises the selection instead of listing every genre, and clears it', async () => {
    renderWithProviders(<ReviewHistory groupId={1} albums={[ROCK, JAZZ]} members={MEMBERS} isLoading={false} />)
    const control = await screen.findByRole('button', { name: 'Filter by genre' })
    await userEvent.click(control)
    await userEvent.click(await screen.findByRole('option', { name: 'rock' }))
    expect(control).toHaveTextContent('rock')
    await userEvent.click(screen.getByRole('option', { name: 'jazz' }))
    expect(control).toHaveTextContent('2 genres')

    await userEvent.click(screen.getByRole('button', { name: 'Clear genre filter' }))
    expect(control).toHaveTextContent('Filter by genre')
    expect(screen.getByText('Guessed Album')).toBeInTheDocument()
    expect(screen.getByText('Unguessed Album')).toBeInTheDocument()
  })
})

describe('ReviewHistory pending genres', () => {
  const ROCK = { ...GUESSED, album: { ...GUESSED.album, genres: ['rock', 'indie', 'pop'] } }
  const JAZZ = { ...UNGUESSED, album: { ...UNGUESSED.album, genres: ['jazz'] } }

  beforeEach(() => {
    mockGetMyReviews.mockResolvedValue([])
    mockGetMyGuesses.mockResolvedValue([])
  })

  function renderPending(albums: GroupAlbumResponse[]) {
    return renderWithProviders(
      <ReviewHistory groupId={1} albums={albums} members={MEMBERS} isLoading={false} />,
    )
  }

  it('shows genres on pending rows', async () => {
    renderPending([ROCK, JAZZ])
    await screen.findByText('Pending Reviews (2)')
    const badge = { selector: '.mantine-Badge-label' }
    expect(screen.getByText('rock', badge)).toBeInTheDocument()
    expect(screen.getByText('indie', badge)).toBeInTheDocument()
    expect(screen.queryByText('pop', badge)).not.toBeInTheDocument()
    expect(screen.getByText('+1')).toBeInTheDocument()
    expect(screen.getByText('jazz', badge)).toBeInTheDocument()
  })

  it('filters pending albums to the selected genres', async () => {
    renderPending([ROCK, JAZZ])
    await userEvent.click(await screen.findByRole('button', { name: 'Filter by genre' }))
    const options = (await screen.findAllByRole('option')).map((o) => o.textContent)
    expect(options).toEqual(['indie', 'jazz', 'pop', 'rock'])

    await userEvent.click(screen.getByRole('option', { name: 'jazz' }))
    expect(screen.getByText('Unguessed Album')).toBeInTheDocument()
    expect(screen.queryByText('Guessed Album')).not.toBeInTheDocument()
    expect(screen.getByText('Pending Reviews (1 of 2)')).toBeInTheDocument()
  })

  it('hides the pending genre filter when no pending album has genres', async () => {
    renderPending([GUESSED, UNGUESSED])
    await screen.findByText('Pending Reviews (2)')
    expect(screen.queryByRole('button', { name: 'Filter by genre' })).not.toBeInTheDocument()
  })
})

describe('ReviewHistory submitting a pending review', () => {
  beforeEach(() => {
    mockGetMyGuesses.mockResolvedValue([])
  })

  it('keeps the confirmation open after the album leaves the pending list, then shows the group reviews', async () => {
    mockGetMyReviews.mockResolvedValueOnce([]).mockResolvedValue([review(GUESSED)])
    renderWithProviders(
      <ReviewHistory groupId={1} albums={[GUESSED]} members={MEMBERS} isLoading={false} />,
    )
    await userEvent.click(await screen.findByText('Review Now'))
    await userEvent.click(screen.getByRole('button', { name: 'Stub submit' }))

    // The album is now reviewed: its pending row (and form) are gone, the modal stays
    await waitFor(() => expect(screen.queryByText('Review form')).not.toBeInTheDocument())
    expect(await screen.findByText('Review submitted')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'See group reviews' }))
    await waitFor(() => expect(screen.queryByText('Review submitted')).not.toBeInTheDocument())
    const drawer = await screen.findByRole('dialog')
    expect(drawer).toHaveTextContent('Guessed Album')
    expect(drawer).toHaveTextContent('View album page')
  })
})

describe('ReviewHistory on mobile', () => {
  const originalMatchMedia = window.matchMedia

  beforeEach(() => {
    mockGetMyReviews.mockResolvedValue([])
    mockGetMyGuesses.mockResolvedValue([])
    window.matchMedia = ((query: string) => ({
      ...originalMatchMedia(query),
      matches: query === '(max-width: 48em)',
    })) as typeof window.matchMedia
    return () => {
      window.matchMedia = originalMatchMedia
    }
  })

  it('opens a pending review in a drawer rather than inside the scrolling table', async () => {
    renderWithProviders(
      <ReviewHistory groupId={1} albums={[GUESSED]} members={MEMBERS} isLoading={false} />,
    )
    await userEvent.click(await screen.findByText('Review Now'))
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByText('Review form')).toBeInTheDocument()
    expect(within(drawer).getByText('Guessed Album')).toBeInTheDocument()
    expect(screen.getAllByText('Review form')).toHaveLength(1)
  })
})
