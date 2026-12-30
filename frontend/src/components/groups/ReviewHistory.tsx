import { useEffect, useMemo, useRef, useState } from 'react'
import { ratingColor, ratingColorTint } from '../../utils/ratingColor'
import { Link, useNavigate } from 'react-router-dom'
import {
  ActionIcon,
  Anchor,
  Avatar,
  Badge,
  Button,
  Collapse,
  Drawer,
  Group,
  Image,
  Paper,
  Select,
  Skeleton,
  Slider,
  Stack,
  Table,
  Text,
  TextInput,
  Tooltip,
  UnstyledButton,
} from '@mantine/core'
import { useDisclosure, useMediaQuery } from '@mantine/hooks'
import { notifications } from '@mantine/notifications'
import { useQuery } from '@tanstack/react-query'
import {
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconChevronUp,
  IconPencil,
  IconSelector,
  IconX,
} from '@tabler/icons-react'
import { albumService } from '../../services/albumService'
import { statsService } from '../../services/statsService'
import { useAuth } from '../../hooks/useAuth'
import { stripFormatting } from '../../utils/richText'
import ReviewComment from '../common/ReviewComment'
import RichTextarea from '../common/RichTextarea'
import { useCheckGuess, useGuessOptions, useUpdateReview } from '../../hooks/useDailySpin'
import { useUnseenReviews } from '../../context/UnseenReviewsContext'
import { ApiError } from '../../services/apiClient'
import PriorityPickMark from '../albums/PriorityPickMark'
import AlbumServiceLinks from '../albums/AlbumServiceLinks'
import LinkRepairControl from '../albums/LinkRepairControl'
import ArtistLink from '../albums/ArtistLink'
import GenreBadges from '../albums/GenreBadges'
import GenreFilter from '../common/GenreFilter'
import { NominatorLinks, NominatorSummary } from '../albums/Nominators'
import GuessResult from '../spin/GuessResult'
import ReviewAndGuessForm from '../spin/ReviewAndGuessForm'
import ReviewSubmittedModal, { type SubmittedReview } from '../spin/ReviewSubmittedModal'
import type { AlbumReviewItem, CheckGuessResponse, GroupAlbumResponse, ReviewResponse } from '../../types/album'
import type { GroupMemberResponse } from '../../types/group'
import type { MemberGuessResult } from '../../types/stats'
import { canGuessAlbum, nominatorUsernames } from '../../utils/nominators'

// ==================== TYPES ====================

type SortField = 'title' | 'artist' | 'date' | 'release' | 'nominator'
type ReviewedSortField = SortField | 'rating' | 'avg_rating'
type SortDir = 'asc' | 'desc'

// Genre badges shown per row; the rest are summarised as "+N"
const MAX_CARD_GENRES = 3
const MAX_ROW_GENRES = 2

// Below this width a review opens in a drawer instead of inside the table row,
// which scrolls sideways and would push the form off-screen.
const MOBILE_QUERY = '(max-width: 48em)'

// ==================== HELPERS ====================

function formatDate(dateStr: string | null): string {
  if (!dateStr) return '—'
  return new Date(dateStr).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  })
}

// The date an album entered the member's history: dealt (dealer groups) or selected
function spunDate(ga: GroupAlbumResponse): string | null {
  return ga.dealt_at ?? ga.selected_date
}

function formatReleaseDate(releaseDate: string | null): string {
  if (!releaseDate) return '—'
  // release_date can be "YYYY", "YYYY-MM", or "YYYY-MM-DD"
  const parts = releaseDate.split('-')
  if (parts.length === 1) return parts[0]
  const year = parts[0]
  const month = new Date(releaseDate + (parts.length === 2 ? '-01' : '')).toLocaleDateString(undefined, { month: 'short' })
  return `${month} ${year}`
}

// The genres present in the given albums, sorted. Filters offer only these, so
// they can never select a genre that matches nothing.
function genreOptionsOf(albums: GroupAlbumResponse[]): string[] {
  return [...new Set(albums.flatMap((ga) => ga.album.genres))].sort((a, b) => a.localeCompare(b))
}

// Whether the album has any of the selected genres (an empty selection matches all)
function matchesGenres(ga: GroupAlbumResponse, selected: string[]): boolean {
  return selected.length === 0 || ga.album.genres.some((g) => selected.includes(g))
}

function sortAlbums(
  albums: GroupAlbumResponse[],
  field: SortField,
  dir: SortDir,
  nominatorKey: (ga: GroupAlbumResponse) => string = () => '',
): GroupAlbumResponse[] {
  return [...albums].sort((a, b) => {
    let av = '',
      bv = ''
    switch (field) {
      case 'title':
        av = a.album.title
        bv = b.album.title
        break
      case 'artist':
        av = a.album.artist
        bv = b.album.artist
        break
      case 'date':
        av = spunDate(a) ?? ''
        bv = spunDate(b) ?? ''
        break
      case 'release':
        av = a.album.release_date ?? ''
        bv = b.album.release_date ?? ''
        break
      case 'nominator':
        av = nominatorKey(a)
        bv = nominatorKey(b)
        break
    }
    return dir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av)
  })
}

function sortReviewedAlbums(
  albums: GroupAlbumResponse[],
  reviewMap: Map<number, ReviewResponse>,
  field: ReviewedSortField,
  dir: SortDir,
  nominatorKey: (ga: GroupAlbumResponse) => string,
): GroupAlbumResponse[] {
  if (field === 'rating') {
    return [...albums].sort((a, b) => {
      const ar = reviewMap.get(a.album_id)?.rating ?? -1
      const br = reviewMap.get(b.album_id)?.rating ?? -1
      return dir === 'asc' ? ar - br : br - ar
    })
  }
  if (field === 'avg_rating') {
    return [...albums].sort((a, b) => {
      const ar = a.avg_rating ?? -1
      const br = b.avg_rating ?? -1
      return dir === 'asc' ? ar - br : br - ar
    })
  }
  return sortAlbums(albums, field, dir, nominatorKey)
}

// ==================== SORT BUTTON ====================

interface SortButtonProps<F extends string> {
  field: F
  label: string
  active: F
  dir: SortDir
  onClick: (f: F) => void
}

function SortButton<F extends string>({ field, label, active, dir, onClick }: SortButtonProps<F>) {
  const Icon =
    active !== field ? IconSelector : dir === 'asc' ? IconChevronUp : IconChevronDown
  return (
    <UnstyledButton
      onClick={() => onClick(field)}
      style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 12 }}
      c="dimmed"
    >
      {label}
      <Icon size={13} />
    </UnstyledButton>
  )
}

// ==================== COVER CELL ====================

function CoverCell({ src }: { src: string | null }) {
  return src ? (
    <Image src={src} w={36} h={36} radius="sm" style={{ flexShrink: 0 }} />
  ) : (
    <div
      style={{
        width: 36,
        height: 36,
        background: 'var(--mantine-color-dark-5)',
        borderRadius: 4,
        flexShrink: 0,
      }}
    />
  )
}

// ==================== INLINE GUESS FORM ====================

interface InlineGuessFormProps {
  groupId: number
  ga: GroupAlbumResponse
}

function InlineGuessForm({ groupId, ga }: InlineGuessFormProps) {
  const { user } = useAuth()
  const [selected, setSelected] = useState<number | 'chaos' | null>(null)
  const { data: optionsData, isLoading: optionsLoading } = useGuessOptions(groupId, ga.id)
  const checkGuess = useCheckGuess(groupId, ga.id)

  const eligible = optionsData?.options.filter((o) => o.user_id !== user?.id) ?? []
  const hasChaosOption = optionsData?.has_chaos_option ?? false

  const handleSubmit = async () => {
    if (selected === null) return
    try {
      await checkGuess.mutateAsync({ guessed_user_id: selected === 'chaos' ? null : selected })
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Could not submit guess'
      notifications.show({ color: 'red', message })
    }
  }

  if (optionsLoading) return <Skeleton h={40} />

  return (
    <Stack gap="xs">
      <Text size="sm" fw={600}>Who nominated this?</Text>
      <Group gap="xs">
        {eligible.map((o) => {
          const isSelected = selected === o.user_id
          const fullName = [o.first_name, o.last_name].filter(Boolean).join(' ')
          const tooltipLabel = fullName ? `${fullName} (${o.username})` : o.username
          return (
            <Tooltip key={o.user_id} label={tooltipLabel} withArrow>
              <Avatar
                size="md"
                radius="xl"
                color="violet"
                variant={isSelected ? 'filled' : 'light'}
                style={{
                  cursor: 'pointer',
                  outline: isSelected ? '2px solid var(--mantine-color-violet-5)' : 'none',
                  outlineOffset: 2,
                }}
                onClick={() => setSelected(isSelected ? null : o.user_id)}
              >
                {o.username[0].toUpperCase()}
              </Avatar>
            </Tooltip>
          )
        })}
        {hasChaosOption && (
          <Tooltip label="Outside the group — random pick" withArrow>
            <Avatar
              size="md"
              radius="xl"
              color="gray"
              variant={selected === 'chaos' ? 'filled' : 'light'}
              style={{
                cursor: 'pointer',
                outline: selected === 'chaos' ? '2px solid var(--mantine-color-gray-5)' : 'none',
                outlineOffset: 2,
              }}
              onClick={() => setSelected(selected === 'chaos' ? null : 'chaos')}
            >
              ?
            </Avatar>
          </Tooltip>
        )}
      </Group>
      <Button
        size="xs"
        disabled={selected === null}
        loading={checkGuess.isPending}
        onClick={handleSubmit}
        w="fit-content"
      >
        Submit guess
      </Button>
    </Stack>
  )
}

// ==================== UNREVIEWED ROW ====================

interface ReviewPaneProps {
  ga: GroupAlbumResponse
  groupId: number
  allowGuessing: boolean
  onSubmitted: (submitted: SubmittedReview) => void
  onLinkRepairOpenChange?: (open: boolean) => void
}

// Service links plus the review form for an album the member hasn't reviewed
function ReviewPane({ ga, groupId, allowGuessing, onSubmitted, onLinkRepairOpenChange }: ReviewPaneProps) {
  return (
    <Stack gap="md">
      <Stack gap={4}>
        <AlbumServiceLinks album={ga.album} />
        <LinkRepairControl album={ga.album} onOpenChange={onLinkRepairOpenChange} />
      </Stack>
      <ReviewAndGuessForm
        albumId={ga.album_id}
        groupId={groupId}
        groupAlbumId={ga.id}
        addedBy={ga.added_by}
        allowGuessing={allowGuessing}
        onSubmitted={onSubmitted}
      />
    </Stack>
  )
}

// ==================== DRAWER TITLE ====================

function DrawerAlbumTitle({ ga, showAvg }: { ga: GroupAlbumResponse; showAvg: boolean }) {
  const { album } = ga
  return (
    <Group gap="sm" wrap="nowrap" style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
      {album.cover_url
        ? <Image src={album.cover_url} w={52} h={52} radius="sm" style={{ flexShrink: 0 }} />
        : <div style={{ width: 52, height: 52, background: 'var(--mantine-color-dark-5)', borderRadius: 4, flexShrink: 0 }} />
      }
      <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
        <Group gap={4} wrap="nowrap">
          <Text size="sm" fw={600} lineClamp={1} style={{ minWidth: 0 }}>{album.title}</Text>
          {ga.is_priority_pick && <PriorityPickMark variant="icon" />}
        </Group>
        <ArtistLink artist={album.artist} size="xs" lineClamp={1} />
        <Text size="xs" c="dimmed">{formatReleaseDate(album.release_date)}</Text>
      </Stack>
      {showAvg && ga.avg_rating !== null && (
        <Text fw={700} size="lg" c={ratingColor(ga.avg_rating)} style={{ flexShrink: 0 }}>{ga.avg_rating}</Text>
      )}
    </Group>
  )
}

// ==================== UNREVIEWED ROW ====================

interface UnreviewedRowProps {
  ga: GroupAlbumResponse
  groupId: number
  isExpanded: boolean
  onToggle: () => void
  onSubmitted: (submitted: SubmittedReview) => void
  allowGuessing?: boolean
  hasDraft?: boolean
}

function UnreviewedRow({ ga, groupId, isExpanded, onToggle, onSubmitted, allowGuessing = true, hasDraft = false }: UnreviewedRowProps) {
  const { album } = ga
  const navigate = useNavigate()
  const actionColor = isExpanded ? 'dimmed' : hasDraft ? 'teal' : 'violet'
  const actionLabel = isExpanded ? 'Collapse' : hasDraft ? 'Continue' : 'Review Now'

  return (
    <>
      <Table.Tr style={{ cursor: 'pointer' }} onClick={onToggle}>
        <Table.Td>
          <CoverCell src={album.cover_url} />
        </Table.Td>
        <Table.Td>
          <Group gap={4} wrap="nowrap">
            <Text
              size="sm"
              fw={500}
              lineClamp={1}
              style={{ cursor: 'pointer', minWidth: 0 }}
              onClick={(e) => { e.stopPropagation(); navigate(`/albums/${ga.album_id}`) }}
              onMouseEnter={(e) => { e.currentTarget.style.textDecoration = 'underline' }}
              onMouseLeave={(e) => { e.currentTarget.style.textDecoration = 'none' }}
            >
              {album.title}
            </Text>
            {ga.is_priority_pick && <PriorityPickMark variant="icon" />}
          </Group>
        </Table.Td>
        <Table.Td>
          <ArtistLink artist={album.artist} size="sm" lineClamp={1} />
        </Table.Td>
        <Table.Td style={{ maxWidth: 200 }}>
          <GenreBadges genres={album.genres} max={MAX_ROW_GENRES} />
        </Table.Td>
        <Table.Td>
          <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
            {formatReleaseDate(album.release_date)}
          </Text>
        </Table.Td>
        <Table.Td>
          <Text size="sm" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
            {formatDate(spunDate(ga))}
          </Text>
        </Table.Td>
        <Table.Td>
          <Group gap={4} justify="flex-end">
            {isExpanded
              ? <IconChevronUp size={14} />
              : <IconPencil size={14} color={`var(--mantine-color-${hasDraft ? 'teal' : 'violet'}-6)`} />
            }
            <Text size="xs" c={actionColor}>
              {actionLabel}
            </Text>
          </Group>
        </Table.Td>
      </Table.Tr>

      {isExpanded && (
        <Table.Tr>
          <Table.Td
            colSpan={7}
            style={{ background: 'var(--mantine-color-dark-7)', padding: '16px 20px' }}
          >
            <ReviewPane ga={ga} groupId={groupId} allowGuessing={allowGuessing} onSubmitted={onSubmitted} />
          </Table.Td>
        </Table.Tr>
      )}
    </>
  )
}

// ==================== PEER REVIEW PANEL ====================

interface PeerReviewPanelProps {
  ga: GroupAlbumResponse
  review: ReviewResponse
  members: GroupMemberResponse[]
  nominators: string[]
  groupId: number
  allowGuessing: boolean
  guessResult: CheckGuessResponse | undefined
  currentUserId: number | undefined
  startInEditMode?: boolean
}

function PeerReviewPanel({ ga, review, members, nominators, groupId, allowGuessing, guessResult, currentUserId, startInEditMode = false }: PeerReviewPanelProps) {
  const [editMode, setEditMode] = useState(false)
  const [editRating, setEditRating] = useState<number>(review.rating ?? 0)
  const [editComment, setEditComment] = useState(review.comment ?? '')
  const [expandedCards, setExpandedCards] = useState<Set<number>>(new Set())
  // groupId makes the edit invalidate this group's history (its avg_rating column).
  const updateReview = useUpdateReview(ga.album_id, groupId)

  useEffect(() => {
    if (startInEditMode) setEditMode(true)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const { data: allReviews = [], isLoading: reviewsLoading } = useQuery({
    queryKey: ['albums', ga.album_id, 'reviews', groupId],
    queryFn: () => albumService.getAllReviews(ga.album_id, groupId),
  })

  const canGuess = canGuessAlbum(ga, currentUserId, allowGuessing)
  // Peer guesses would give away the nominator, so only ask for them once this
  // member's own guess is settled. The backend withholds them regardless.
  const guessesSettled = !canGuess || guessResult !== undefined

  const { data: guessStats } = useQuery({
    queryKey: ['stats', groupId, 'albums', ga.id, 'guesses'],
    queryFn: () => statsService.getAlbumGuessStats(groupId, ga.id),
    enabled: allowGuessing && guessesSettled,
  })

  const memberGuessLookup = useMemo(() => {
    const map = new Map<number, MemberGuessResult>()
    for (const g of guessStats?.guesses ?? []) {
      map.set(g.guessing_user_id, g)
    }
    return map
  }, [guessStats])

  const toggleCard = (id: number) =>
    setExpandedCards((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const memberIds = useMemo(() => new Set(members.map((m) => m.user_id)), [members])
  const memberReviews = useMemo(
    () =>
      allReviews
        .filter((r) => memberIds.has(r.user_id))
        .sort((a, b) => {
          const aTime = new Date(a.updated_at ?? a.reviewed_at).getTime()
          const bTime = new Date(b.updated_at ?? b.reviewed_at).getTime()
          return bTime - aTime
        }),
    [allReviews, memberIds],
  )
  const displayReviews = memberReviews.length > 0 ? memberReviews : [review]

  const handleSave = async () => {
    try {
      await updateReview.mutateAsync({
        reviewId: review.id,
        data: { rating: editRating, comment: editComment || undefined },
      })
      setEditMode(false)
      notifications.show({ color: 'green', message: 'Review updated' })
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Could not update review'
      notifications.show({ color: 'red', message })
    }
  }

  return (
    <Stack gap="sm">
      {canGuess && (
        guessResult
          ? <GuessResult result={guessResult} />
          : <InlineGuessForm groupId={groupId} ga={ga} />
      )}
      {/* Guessers see the nominators in their GuessResult; everyone else sees them here */}
      {!canGuess && nominators.length > 0 && (
        <Text size="sm" c="dimmed">
          Nominated by <NominatorLinks usernames={nominators} />
        </Text>
      )}
      {reviewsLoading
        ? <Skeleton h={60} radius="sm" />
        : displayReviews.map((r) => {
          const username = ('username' in r ? (r as AlbumReviewItem).username : members.find((m) => m.user_id === r.user_id)?.username) ?? 'Unknown'
          const fullName = ('first_name' in r ? [(r as AlbumReviewItem).first_name, (r as AlbumReviewItem).last_name].filter(Boolean).join(' ') : '')
          const memberName = fullName ? `${fullName} (${username})` : username
          const isMine = r.user_id === review.user_id
          const isCardExpanded = expandedCards.has(r.id) || (isMine && editMode)
          const previewLine = r.comment ? stripFormatting(r.comment.split('\n')[0]) : undefined
          const memberGuess = allowGuessing && guessesSettled ? memberGuessLookup.get(r.user_id) : undefined

          return (
            <Paper key={r.id} withBorder p="sm" style={{ background: ratingColorTint(r.rating) }}>
              <Group
                justify="space-between"
                wrap="nowrap"
                mb={isCardExpanded || previewLine ? 6 : 0}
                style={{ cursor: 'pointer' }}
                onClick={() => { if (!(isMine && editMode)) toggleCard(r.id) }}
              >
                <Stack gap={2}>
                  <Group gap={4}>
                    <Text size="sm" fw={600}>{memberName}</Text>
                    {isMine && <Text size="xs" c="dimmed">(you)</Text>}
                  </Group>
                  {memberGuess && (
                    <Group gap={3} wrap="nowrap">
                      <Text size="xs" c="dimmed">guessed:</Text>
                      {memberGuess.is_chaos
                        ? <Text size="xs" c="dimmed">random</Text>
                        : <Anchor component={Link} to={`/users/${memberGuess.guessed_username}`} size="xs" c="dimmed" onClick={(e) => e.stopPropagation()}>{memberGuess.guessed_username}</Anchor>
                      }
                      {memberGuess.correct
                        ? <IconCheck size={10} color="var(--mantine-color-green-6)" />
                        : <IconX size={10} color="var(--mantine-color-red-6)" />
                      }
                    </Group>
                  )}
                </Stack>
                <Group gap={4} wrap="nowrap">
                  <Text size="sm" fw={700} c={ratingColor(r.rating)}>{r.rating}</Text>
                  {isMine && !editMode && (
                    <ActionIcon
                      size="xs"
                      variant="subtle"
                      onClick={(e) => {
                        e.stopPropagation()
                        setEditRating(r.rating ?? 0)
                        setEditComment(r.comment ?? '')
                        setEditMode(true)
                      }}
                    >
                      <IconPencil size={11} />
                    </ActionIcon>
                  )}
                  {!(isMine && editMode) && (
                    isCardExpanded
                      ? <IconChevronUp size={13} />
                      : <IconChevronDown size={13} />
                  )}
                </Group>
              </Group>

              {!isCardExpanded && previewLine && (
                <Text size="xs" c="dimmed" fs="italic" lineClamp={1}>
                  {previewLine}
                </Text>
              )}

              {isCardExpanded && (
                isMine && editMode ? (
                  <Stack gap="sm">
                    <div>
                      <Group justify="space-between" mb={4}>
                        <Text size="xs">Rating</Text>
                        <Text size="xs" fw={500} c={ratingColor(editRating)}>{editRating} / 10</Text>
                      </Group>
                      <Slider
                        min={0} max={10} step={0.1}
                        color={ratingColor(editRating)}
                        value={editRating} onChange={setEditRating}
                        marks={[0, 2, 4, 6, 8, 10].map((v) => ({ value: v, label: String(v) }))}
                        mb="lg"
                      />
                    </div>
                    <RichTextarea
                      label="Comment (optional)"
                      value={editComment}
                      onChange={setEditComment}
                      maxLength={5000}
                      size="xs"
                    />
                    <Group gap="xs">
                      <Button size="xs" loading={updateReview.isPending} onClick={handleSave}>Save</Button>
                      <Button size="xs" variant="default" onClick={() => setEditMode(false)}>Cancel</Button>
                    </Group>
                  </Stack>
                ) : (
                  <ReviewComment comment={r.comment} emptyLabel="No notes left." />
                )
              )}
            </Paper>
          )
        })
      }
    </Stack>
  )
}

// ==================== REVIEWED CARD ====================

interface ReviewedCardProps {
  ga: GroupAlbumResponse
  review: ReviewResponse
  nominators: string[]
  allowGuessing: boolean
  guessResult: CheckGuessResponse | undefined
  currentUserId: number | undefined
  hasNewReviews: boolean
  onClick: () => void
}

function ReviewedCard({ ga, review, nominators, allowGuessing, guessResult, currentUserId, hasNewReviews, onClick }: ReviewedCardProps) {
  const { album } = ga
  const groupAvg = ga.avg_rating
  const isSelfNominated = currentUserId !== undefined && currentUserId === ga.added_by
  const canGuess = canGuessAlbum(ga, currentUserId, allowGuessing)

  return (
    <Paper
      withBorder
      p="sm"
      style={{
        cursor: 'pointer',
        boxShadow: hasNewReviews ? 'inset 3px 0 0 var(--mantine-color-violet-5)' : undefined,
      }}
      onClick={onClick}
    >
      <Group gap="sm" wrap="nowrap">
        <CoverCell src={album.cover_url} />
        <Stack gap={2} style={{ flex: 1, minWidth: 0 }}>
          <Group gap={4} wrap="nowrap">
            <Text size="sm" fw={500} lineClamp={1} style={{ minWidth: 0 }}>{album.title}</Text>
            {ga.is_priority_pick && <PriorityPickMark variant="icon" />}
          </Group>
          <ArtistLink artist={album.artist} size="xs" lineClamp={1} />
          <Group gap={6}>
            {groupAvg !== null && (
              <Text size="xs" c="dimmed">
                avg: <Text span fw={600} c={ratingColor(groupAvg)} size="xs">{groupAvg}</Text>
              </Text>
            )}
            <Text size="xs" c="dimmed">{formatDate(spunDate(ga))}</Text>
          </Group>
          <GenreBadges genres={album.genres} max={MAX_CARD_GENRES} />
        </Stack>
        <Stack gap={2} align="flex-end" style={{ flexShrink: 0 }}>
          <Text fw={700} size="md" c={ratingColor(review.rating)}>{review.rating}</Text>
          {canGuess && !guessResult ? (
            <Badge variant="light" color="violet" size="xs">Guess?</Badge>
          ) : (
            <NominatorSummary
              usernames={nominators}
              c={
                isSelfNominated ? 'yellow.5'
                : canGuess && guessResult
                  ? guessResult.correct ? 'green.6' : 'red.6'
                  : 'dimmed'
              }
            />
          )}
        </Stack>
      </Group>
    </Paper>
  )
}

// ==================== MAIN COMPONENT ====================


interface Props {
  groupId: number
  albums: GroupAlbumResponse[]
  members: GroupMemberResponse[]
  isLoading: boolean
  allowGuessing?: boolean
  focusAlbumId?: number | null
  /** Called when the review drawer closes, so a deep-linked focus can be dropped from the URL. */
  onCloseReview?: () => void
}

export default function ReviewHistory({ groupId, albums, members, isLoading, allowGuessing = true, focusAlbumId, onCloseReview }: Props) {
  const { user } = useAuth()
  const { isUnseen, markSeen } = useUnseenReviews()
  const [pendingOpen, { toggle: togglePending }] = useDisclosure(true)
  const [inProgressOpen, { toggle: toggleInProgress }] = useDisclosure(true)
  const [expandedId, setExpandedId] = useState<number | null>(null)
  const [expandedInProgressId, setExpandedInProgressId] = useState<number | null>(null)
  const [expandedReviewedId, setExpandedReviewedId] = useState<number | null>(null)
  // While a link-repair modal is open over the drawer, Escape belongs to it.
  const [linkRepairOpen, setLinkRepairOpen] = useState(false)
  const scrolledToAlbumId = useRef<number | null>(null)

  const [unreviewedField, setUnreviewedField] = useState<SortField>('date')
  const [unreviewedDir, setUnreviewedDir] = useState<SortDir>('desc')
  const [reviewedField, setReviewedField] = useState<ReviewedSortField>('date')
  const [reviewedDir, setReviewedDir] = useState<SortDir>('desc')
  const [reviewedFilter, setReviewedFilter] = useState('')
  const [genreFilter, setGenreFilter] = useState<string[]>([])
  const [pendingGenreFilter, setPendingGenreFilter] = useState<string[]>([])
  const isMobile = useMediaQuery(MOBILE_QUERY)
  // On mobile, the pending/in-progress album being reviewed in the drawer
  const [reviewDrawerId, setReviewDrawerId] = useState<number | null>(null)
  // A review just submitted from this view. The album leaves the pending list
  // (unmounting its form) once saved, so the confirmation lives here instead.
  const [submitted, setSubmitted] = useState<(SubmittedReview & { gaId: number }) | null>(null)

  // The page stays mounted across groups; another group's genres don't apply here
  useEffect(() => {
    setGenreFilter([])
    setPendingGenreFilter([])
  }, [groupId])

  const toggleUnreviewedSort = (f: SortField) => {
    if (unreviewedField === f) setUnreviewedDir((d) => (d === 'asc' ? 'desc' : 'asc'))
    else { setUnreviewedField(f); setUnreviewedDir('asc') }
  }
  const { data: myReviewsList = [], isLoading: myReviewsLoading } = useQuery({
    queryKey: ['groups', groupId, 'reviews', 'me'],
    queryFn: () => albumService.getMyReviewsForGroup(groupId),
    enabled: !!groupId && albums.length > 0,
  })

  const { data: myGuessesList = [], isLoading: guessesLoading } = useQuery({
    queryKey: ['groups', groupId, 'guesses', 'me'],
    queryFn: () => albumService.getMyGuessesForGroup(groupId),
    enabled: !!groupId && albums.length > 0,
  })

  const reviewsLoading = myReviewsLoading || guessesLoading

  const reviewMap = useMemo(() => {
    const map = new Map<number, ReviewResponse>()
    for (const review of myReviewsList) {
      map.set(review.album_id, review)
    }
    return map
  }, [myReviewsList])

  const guessMap = useMemo(() => {
    const map = new Map<number, CheckGuessResponse>()
    for (const guess of myGuessesList) {
      map.set(guess.guess.group_album_id, guess)
    }
    return map
  }, [myGuessesList])

  // Nominators of each album whose nominators this member may see. An album is
  // absent while the member still has a guess to make on it, so the history
  // (including its filter and sort) never gives the answer away.
  const revealedNominators = useMemo(() => {
    const map = new Map<number, string[]>()
    for (const ga of albums) {
      const hidden = canGuessAlbum(ga, user?.id, allowGuessing) && !guessMap.has(ga.id)
      if (!hidden) map.set(ga.id, nominatorUsernames(ga, members))
    }
    return map
  }, [albums, members, allowGuessing, user?.id, guessMap])

  const pending = useMemo(
    () => albums.filter((ga) => !reviewMap.get(ga.album_id)),
    [albums, reviewMap],
  )
  const inProgress = useMemo(
    () => albums.filter((ga) => reviewMap.get(ga.album_id)?.is_draft),
    [albums, reviewMap],
  )
  const reviewed = useMemo(
    () => albums.filter((ga) => {
      const review = reviewMap.get(ga.album_id)
      return review && !review.is_draft
    }),
    [albums, reviewMap],
  )

  const pendingGenreOptions = useMemo(() => genreOptionsOf(pending), [pending])
  const sortedPending = useMemo(
    () => sortAlbums(
      pending.filter((ga) => matchesGenres(ga, pendingGenreFilter)),
      unreviewedField,
      unreviewedDir,
    ),
    [pending, pendingGenreFilter, unreviewedField, unreviewedDir],
  )
  const sortedInProgress = useMemo(
    () => sortAlbums(inProgress, unreviewedField, unreviewedDir),
    [inProgress, unreviewedField, unreviewedDir],
  )
  const genreOptions = useMemo(() => genreOptionsOf(reviewed), [reviewed])

  const filteredReviewed = useMemo(() => {
    const q = reviewedFilter.toLowerCase()
    return reviewed.filter(
      (ga) =>
        matchesGenres(ga, genreFilter) &&
        (!q ||
          ga.album.title.toLowerCase().includes(q) ||
          ga.album.artist.toLowerCase().includes(q) ||
          (revealedNominators.get(ga.id) ?? []).some((u) => u.toLowerCase().includes(q))),
    )
  }, [reviewed, reviewedFilter, genreFilter, revealedNominators])

  const sortedReviewed = useMemo(
    () => sortReviewedAlbums(
      filteredReviewed,
      reviewMap,
      reviewedField,
      reviewedDir,
      (ga) => (revealedNominators.get(ga.id) ?? []).join(', '),
    ),
    [filteredReviewed, reviewMap, reviewedField, reviewedDir, revealedNominators],
  )

  const toggleExpand = (id: number) => setExpandedId((prev) => (prev === id ? null : id))
  const toggleInProgressExpand = (id: number) => setExpandedInProgressId((prev) => (prev === id ? null : id))

  const handleSubmitted = (ga: GroupAlbumResponse) => (result: SubmittedReview) => {
    setReviewDrawerId(null)
    setSubmitted({ ...result, gaId: ga.id })
  }

  useEffect(() => {
    // Forget the last focus once it's cleared, so following the same link
    // again reopens the review.
    if (!focusAlbumId) {
      scrolledToAlbumId.current = null
      return
    }
    if (scrolledToAlbumId.current === focusAlbumId || isLoading || reviewsLoading) return
    const targetGa = reviewed.find((ga) => ga.album_id === focusAlbumId)
    if (!targetGa) return

    setExpandedReviewedId(targetGa.id)
    markSeen(groupId, focusAlbumId)
    scrolledToAlbumId.current = focusAlbumId
  }, [focusAlbumId, reviewed, isLoading, reviewsLoading]) // eslint-disable-line react-hooks/exhaustive-deps

  if (isLoading || reviewsLoading) {
    return (
      <Stack gap="xs">
        {Array.from({ length: 5 }).map((_, i) => (
          <Skeleton key={i} h={52} radius="sm" />
        ))}
      </Stack>
    )
  }

  if (!albums.length) {
    return <Text c="dimmed" size="sm">No albums have been spun yet.</Text>
  }

  const unreviewedTable = (rows: GroupAlbumResponse[], expandedRowId: number | null, onToggle: (id: number) => void, hasDraft: boolean) => (
    <Table.ScrollContainer minWidth={600}>
    <Table highlightOnHover verticalSpacing="sm">
      <Table.Thead>
        <Table.Tr>
          <Table.Th w={52} />
          <Table.Th>
            <SortButton field="title" label="Album" active={unreviewedField} dir={unreviewedDir} onClick={toggleUnreviewedSort} />
          </Table.Th>
          <Table.Th>
            <SortButton field="artist" label="Artist" active={unreviewedField} dir={unreviewedDir} onClick={toggleUnreviewedSort} />
          </Table.Th>
          <Table.Th>
            <Text size="xs" c="dimmed">Genres</Text>
          </Table.Th>
          <Table.Th>
            <SortButton field="release" label="Released" active={unreviewedField} dir={unreviewedDir} onClick={toggleUnreviewedSort} />
          </Table.Th>
          <Table.Th>
            <SortButton field="date" label="Selected" active={unreviewedField} dir={unreviewedDir} onClick={toggleUnreviewedSort} />
          </Table.Th>
          <Table.Th />
        </Table.Tr>
      </Table.Thead>
      <Table.Tbody>
        {rows.map((ga) => (
          <UnreviewedRow
            key={ga.id}
            ga={ga}
            groupId={groupId}
            isExpanded={!isMobile && expandedRowId === ga.id}
            onToggle={() => (isMobile ? setReviewDrawerId(ga.id) : onToggle(ga.id))}
            onSubmitted={handleSubmitted(ga)}
            allowGuessing={allowGuessing}
            hasDraft={hasDraft}
          />
        ))}
      </Table.Tbody>
    </Table>
    </Table.ScrollContainer>
  )

  return (
    <Stack gap="xl">
      {inProgress.length > 0 && (
        <Stack gap="xs">
          <UnstyledButton onClick={toggleInProgress}>
            <Group gap="xs">
              {inProgressOpen ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
              <Text fw={600} size="sm" c="teal">
                In Progress ({inProgress.length})
              </Text>
            </Group>
          </UnstyledButton>
          <Collapse in={inProgressOpen}>
            {unreviewedTable(sortedInProgress, expandedInProgressId, toggleInProgressExpand, true)}
          </Collapse>
        </Stack>
      )}

      {pending.length > 0 && (
        <Stack gap="xs">
          <UnstyledButton onClick={togglePending}>
            <Group gap="xs">
              {pendingOpen ? <IconChevronDown size={16} /> : <IconChevronRight size={16} />}
              <Text fw={600} size="sm">
                Pending Reviews ({pendingGenreFilter.length > 0 ? `${sortedPending.length} of ${pending.length}` : pending.length})
              </Text>
            </Group>
          </UnstyledButton>
          <Collapse in={pendingOpen}>
            <Stack gap="xs">
              {(pendingGenreOptions.length > 0 || pendingGenreFilter.length > 0) && (
                <GenreFilter
                  options={pendingGenreOptions}
                  value={pendingGenreFilter}
                  onChange={setPendingGenreFilter}
                  w={{ base: '100%', sm: 260 }}
                />
              )}
              {unreviewedTable(sortedPending, expandedId, toggleExpand, false)}
            </Stack>
          </Collapse>
        </Stack>
      )}

      {reviewed.length > 0 && (
        <Stack gap="xs">
          <Text fw={600} size="sm">Review History</Text>
          {/* Search takes its own line on narrow screens; genre + sort share the next */}
          <Group gap="xs" align="center" wrap="wrap">
            <TextInput
              placeholder="Filter by album, artist, or nominator..."
              size="xs"
              value={reviewedFilter}
              onChange={(e) => setReviewedFilter(e.currentTarget.value)}
              style={{ flex: '1 1 260px' }}
            />
            <Group gap="xs" wrap="nowrap" justify="flex-end" style={{ flex: '1 1 300px' }}>
              {(genreOptions.length > 0 || genreFilter.length > 0) && (
                <GenreFilter
                  options={genreOptions}
                  value={genreFilter}
                  onChange={setGenreFilter}
                  style={{ flex: 1, minWidth: 0 }}
                />
              )}
              <Text size="xs" c="dimmed" visibleFrom="sm" style={{ whiteSpace: 'nowrap' }}>Sort by</Text>
              <Select
                size="xs"
                aria-label="Sort by"
                value={reviewedField}
                onChange={(v) => v && setReviewedField(v as ReviewedSortField)}
                data={[
                  { value: 'date', label: 'Selected Date' },
                  { value: 'title', label: 'Album' },
                  { value: 'artist', label: 'Artist' },
                  { value: 'release', label: 'Released' },
                  { value: 'rating', label: 'My Rating' },
                  { value: 'avg_rating', label: 'Group Avg' },
                  { value: 'nominator', label: 'Nominated By' },
                ]}
                allowDeselect={false}
                w={130}
                style={{ flexShrink: 0 }}
              />
              <ActionIcon
                variant="subtle"
                aria-label={reviewedDir === 'asc' ? 'Sort ascending' : 'Sort descending'}
                onClick={() => setReviewedDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
                style={{ flexShrink: 0 }}
              >
                {reviewedDir === 'asc' ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
              </ActionIcon>
            </Group>
          </Group>
          <Stack gap="xs">
            {sortedReviewed.map((ga) => (
              <ReviewedCard
                key={ga.id}
                ga={ga}
                review={reviewMap.get(ga.album_id)!}
                nominators={revealedNominators.get(ga.id) ?? []}
                allowGuessing={allowGuessing}
                guessResult={guessMap.get(ga.id)}
                currentUserId={user?.id}
                hasNewReviews={isUnseen(groupId, ga.album_id)}
                onClick={() => {
                  setExpandedReviewedId(ga.id)
                  if (isUnseen(groupId, ga.album_id)) markSeen(groupId, ga.album_id)
                }}
              />
            ))}
          </Stack>
          <Drawer
            opened={expandedReviewedId !== null}
            closeOnEscape={!linkRepairOpen}
            onClose={() => {
              setExpandedReviewedId(null)
              onCloseReview?.()
            }}
            position="bottom"
            size="90%"
            title={(() => {
              const ga = reviewed.find((g) => g.id === expandedReviewedId)
              return ga ? <DrawerAlbumTitle ga={ga} showAvg /> : null
            })()}
          >
            {expandedReviewedId !== null && (() => {
              const ga = reviewed.find((g) => g.id === expandedReviewedId)
              const review = ga ? reviewMap.get(ga.album_id) : undefined
              if (!ga || !review) return null
              return (
                <Stack gap="md">
                  <Stack gap={4}>
                    <AlbumServiceLinks album={ga.album} />
                    <LinkRepairControl album={ga.album} onOpenChange={setLinkRepairOpen} />
                  </Stack>
                  <Button
                    component={Link}
                    to={`/albums/${ga.album_id}`}
                    variant="subtle"
                    size="xs"
                    rightSection={<IconChevronRight size={14} />}
                    justify="space-between"
                    fullWidth
                  >
                    View album page
                  </Button>
                  <PeerReviewPanel
                    key={expandedReviewedId}
                    ga={ga}
                    review={review}
                    members={members}
                    nominators={revealedNominators.get(ga.id) ?? []}
                    groupId={groupId}
                    allowGuessing={allowGuessing}
                    guessResult={guessMap.get(ga.id)}
                    currentUserId={user?.id}
                  />
                </Stack>
              )
            })()}
          </Drawer>
        </Stack>
      )}

      {/* On mobile a pending review opens here: the table scrolls sideways, so
          a form inside its row would run off the screen. */}
      {(() => {
        const ga = isMobile ? albums.find((g) => g.id === reviewDrawerId) : undefined
        return (
          <Drawer
            opened={!!ga}
            closeOnEscape={!linkRepairOpen}
            onClose={() => setReviewDrawerId(null)}
            position="bottom"
            size="90%"
            title={ga ? <DrawerAlbumTitle ga={ga} showAvg={false} /> : null}
          >
            {ga && (
              <ReviewPane
                key={ga.id}
                ga={ga}
                groupId={groupId}
                allowGuessing={allowGuessing}
                onSubmitted={handleSubmitted(ga)}
                onLinkRepairOpenChange={setLinkRepairOpen}
              />
            )}
          </Drawer>
        )
      })()}

      <ReviewSubmittedModal
        submitted={submitted}
        onClose={() => setSubmitted(null)}
        viewLabel="See group reviews"
        onViewReviews={() => {
          if (submitted) setExpandedReviewedId(submitted.gaId)
          setSubmitted(null)
        }}
      />
    </Stack>
  )
}
