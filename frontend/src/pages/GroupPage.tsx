import { useEffect } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  ActionIcon,
  Badge,
  Box,
  Button,
  Group,
  Indicator,
  Paper,
  ScrollArea,
  SegmentedControl,
  Skeleton,
  Stack,
  Text,
  ThemeIcon,
  Title,
  Tooltip,
} from '@mantine/core'
import { notifications } from '@mantine/notifications'
import { useDisclosure, useMediaQuery } from '@mantine/hooks'
import { IconDoorExit, IconLock, IconMessageCircle, IconPlus, IconSettings, IconStar, IconStarFilled, IconUserPlus, IconUsersGroup } from '@tabler/icons-react'
import AppShell from '../components/layout/AppShell'
import TodaysSpin from '../components/spin/TodaysSpin'
import ReviewHistory from '../components/groups/ReviewHistory'
import GroupInfo from '../components/groups/GroupInfo'
import LeaveGroupModal from '../components/groups/LeaveGroupModal'
import InviteUserModal from '../components/groups/InviteUserModal'
import MyNominations from '../components/groups/MyNominations'
import ChatOverlay from '../components/chat/ChatOverlay'
import PresenceBadge from '../components/chat/PresenceBadge'
import RecapPopup from '../components/groups/RecapPopup'
import PriorityPickButton from '../components/groups/PriorityPickButton'
import FloatingActionStack, { EDGE_GAP } from '../components/layout/FloatingActionStack'
import AlbumSearchModal from '../components/albums/AlbumSearchModal'
import { useGroup, useGroupMembers, useJoinGroup, useParticipation } from '../hooks/useGroups'
import { useGroupHistory, useNominationCount } from '../hooks/useAlbums'
import { useChatUnread } from '../hooks/useChat'
import { useFavoriteGroup } from '../context/FavoriteGroupContext'
import { useAuth } from '../hooks/useAuth'
import { ApiError } from '../services/apiClient'
import { isRecapEligible } from '../utils/recaps'

type Tab = 'spin' | 'history' | 'info' | 'nominations'

const ROLE_COLOR = { owner: 'violet', admin: 'blue', member: 'gray' } as const

export default function GroupPage() {
  const { groupId } = useParams<{ groupId: string }>()
  const gid = Number(groupId)
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const tab: Tab = (searchParams.get('tab') as Tab) ?? 'spin'
  const focusAlbumId = searchParams.get('album') ? Number(searchParams.get('album')) : null
  const [leaveOpened, { open: openLeave, close: closeLeave }] = useDisclosure(false)
  const [inviteOpened, { open: openInvite, close: closeInvite }] = useDisclosure(false)
  const [nominateOpened, { open: openNominate, close: closeNominate }] = useDisclosure(false)
  const isMobile = useMediaQuery('(max-width: 768px)')

  const { user, isInitializing } = useAuth()
  // Wait for the auth bootstrap (silent token refresh + /me) to resolve before
  // fetching the group — otherwise this can race ahead with no Authorization
  // header, and for anonymously-viewable groups the backend happily returns
  // 200 with current_user_role: null instead of 401, so it never self-heals.
  const { data: group, isLoading: groupQueryLoading, isError: groupError } = useGroup(gid, !isInitializing)
  // The query is disabled (not merely slow) while auth is initializing, so its
  // own isLoading stays false with no data yet — fold isInitializing back in.
  const groupLoading = isInitializing || groupQueryLoading
  const isMember = !!group?.current_user_role
  const canAnonymouslyView = !!group && (group.is_global || group.is_bot_group)
  const { data: members = [], isLoading: membersLoading } = useGroupMembers(gid, isMember || canAnonymouslyView)
  // Only the Review History tab renders the history, and it is the heaviest read
  // in the app — don't pay for it on every visit to the spin tab.
  const { data: historyAlbums = [], isLoading: albumsLoading } = useGroupHistory(
    gid,
    (isMember || canAnonymouslyView) && tab === 'history',
  )
  const { data: nominationCount } = useNominationCount(gid, isMember)
  const priorityPickEnabled = isMember && !!group && !group.is_global && !group.settings?.dealer_mode
  // Shares PriorityPickButton's query, so this costs no extra request.
  const { data: participation } = useParticipation(gid, priorityPickEnabled)
  const priorityPickReady =
    participation?.threshold != null && participation.can_pick && !participation.pending_pick
  const joinGroup = useJoinGroup()

  // Chat open state lives in the URL so a mention notification can deep-link
  // straight into an open conversation (/groups/:id?chat=1).
  const chatOpen = searchParams.get('chat') === '1'

  const hasUnreadChat = useChatUnread(gid) > 0
  const chatTooltip = chatOpen
    ? 'Hide chat'
    : hasUnreadChat
      ? 'New messages'
      : 'Open group chat'

  const setChatOpen = (open: boolean) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (open) next.set('chat', '1')
      else next.delete('chat')
      return next
    }, { replace: true })
  }

  // A notification deep-links to a review via ?album=; once the user closes it,
  // drop the param so a refresh or back navigation doesn't reopen it.
  const clearFocusAlbum = () => {
    if (!searchParams.has('album')) return
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete('album')
      return next
    }, { replace: true })
  }

  const { favoriteId, toggleFavorite } = useFavoriteGroup()

  // Anonymous visitors may only browse the global group or bot groups —
  // everything else (including a 401 from the group fetch itself) sends
  // them to log in.
  useEffect(() => {
    if (user) return
    if (groupError || (!groupLoading && group && !canAnonymouslyView)) {
      navigate('/login', { replace: true })
    }
  }, [user, groupError, groupLoading, group, canAnonymouslyView, navigate])

  const handleJoin = async () => {
    if (!group) return
    try {
      await joinGroup.mutateAsync(gid)
      notifications.show({ color: 'green', message: `Joined "${group.name}"` })
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Could not join group'
      notifications.show({ color: 'red', message })
    }
  }

  const canManage =
    group?.current_user_role === 'owner' ||
    group?.current_user_role === 'admin' ||
    // Site admins can access the global group's settings page to toggle dealer
    // mode — its own owner/admin roles don't apply since it has no privileged tier
    (!!group?.is_global && !!user?.is_admin)

  const ROLE_RANK: Record<string, number> = { owner: 0, admin: 1, member: 2 }
  const minRoleToInvite = group?.settings?.min_role_to_add_members ?? 'admin'
  const canInvite =
    !!group?.current_user_role &&
    (ROLE_RANK[group.current_user_role] ?? 99) <= (ROLE_RANK[minRoleToInvite] ?? 99)

  const minRoleToNominate = group?.settings?.min_role_to_nominate ?? 'member'
  const dailyLimit = group?.settings?.daily_nomination_limit ?? null
  const todayCount = nominationCount?.today_count ?? 0
  const dailyLimitReached = dailyLimit !== null && todayCount >= dailyLimit
  const canNominate =
    !!group?.current_user_role &&
    !group?.is_global &&
    (ROLE_RANK[group.current_user_role] ?? 99) <= (ROLE_RANK[minRoleToNominate] ?? 99) &&
    !dailyLimitReached

  const nominateTooltip = group?.is_global
    ? 'Nominations are not open for the global group'
    : dailyLimitReached
      ? `Daily nomination limit of ${dailyLimit} reached — come back tomorrow`
      : "You don't have permission to nominate albums in this group"

  return (
    <AppShell>
      <Stack gap="lg">
        {groupLoading ? (
          <Skeleton h={40} w={200} />
        ) : (
          <Group justify="space-between" align="flex-start">
            <div>
              <Group gap="sm" mb={4}>
                <Title order={3}>{group?.name}</Title>
                {group?.current_user_role && (
                  <Badge size="sm" color={ROLE_COLOR[group.current_user_role]} variant="light">
                    {group.current_user_role}
                  </Badge>
                )}
              </Group>
              <Group gap="xs">
                <Text size="sm" c="dimmed">
                  {group?.is_public ? 'Public' : 'Private'} · {group?.member_count} member
                  {group?.member_count !== 1 ? 's' : ''}
                </Text>
                {isMember && <PresenceBadge groupId={gid} size="xs" onClick={() => setChatOpen(true)} />}
              </Group>
            </div>

            <Group gap="xs">
              {user && (isMember ? (
                <>
                  <Tooltip label={favoriteId === gid ? 'Remove from favorites' : 'Set as favorite group'}>
                    <ActionIcon
                      variant="subtle"
                      color={favoriteId === gid ? 'yellow' : 'gray'}
                      onClick={() => toggleFavorite(gid)}
                      aria-label={favoriteId === gid ? 'Remove from favorites' : 'Set as favorite group'}
                    >
                      {favoriteId === gid ? <IconStarFilled size={18} /> : <IconStar size={18} />}
                    </ActionIcon>
                  </Tooltip>
                  {canInvite && (
                    <Tooltip label="Invite member">
                      <ActionIcon variant="subtle" onClick={openInvite}>
                        <IconUserPlus size={18} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                  {canManage && (
                    <Tooltip label="Group settings">
                      <ActionIcon
                        variant="subtle"
                        onClick={() => navigate(`/groups/${gid}/settings`)}
                      >
                        <IconSettings size={18} />
                      </ActionIcon>
                    </Tooltip>
                  )}
                  <Tooltip label="Leave group">
                    <ActionIcon variant="subtle" color="red" onClick={openLeave}>
                      <IconDoorExit size={18} />
                    </ActionIcon>
                  </Tooltip>
                </>
              ) : group?.is_public ? (
                <Button
                  size="xs"
                  leftSection={<IconUserPlus size={16} />}
                  loading={joinGroup.isPending}
                  onClick={handleJoin}
                >
                  Join group
                </Button>
              ) : null)}
            </Group>
          </Group>
        )}

        {groupLoading ? (
          // Group hasn't loaded yet — hold off on rendering tab content below,
          // since TodaysSpin picks SharedSpin vs. DealerSpin off `group` and
          // would otherwise mount the wrong one and swap out from under itself
          // (and its own `album` focus) once the real group data arrives.
          <Skeleton h={200} radius="md" />
        ) : group && !isMember && user ? (
          <Paper withBorder p="xl" radius="md">
            <Stack align="center" gap="md">
              <ThemeIcon size={48} radius="xl" variant="light" color="violet">
                {group.is_public ? <IconUsersGroup size={26} /> : <IconLock size={26} />}
              </ThemeIcon>
              <Stack align="center" gap={4}>
                <Text fw={600}>You're not a member of this group yet</Text>
                <Text size="sm" c="dimmed" ta="center">
                  {group.is_public
                    ? 'Join to see the daily spin, review history, and nominate albums.'
                    : 'This group is private — ask a member for an invitation to get in.'}
                </Text>
              </Stack>
              {group.is_public && (
                <Button
                  leftSection={<IconUserPlus size={16} />}
                  loading={joinGroup.isPending}
                  onClick={handleJoin}
                >
                  Join group
                </Button>
              )}
            </Stack>
          </Paper>
        ) : group && !user && !canAnonymouslyView ? (
          // Anonymous visitor on a non-public group — redirecting to /login.
          <Skeleton h={200} radius="md" />
        ) : (
          <>
            <Box
              p={3}
              style={{
                background:
                  'linear-gradient(135deg, var(--mantine-color-violet-9) 0%, var(--mantine-color-dark-6) 100%)',
                borderRadius: 'var(--mantine-radius-sm)',
              }}
            >
              <ScrollArea type="scroll" scrollbarSize={0}>
                <SegmentedControl
                  fullWidth={!isMobile}
                  value={tab}
                  onChange={(v) => setSearchParams((prev) => {
                    const next = new URLSearchParams(prev)
                    next.set('tab', v)
                    // A deep-linked album only means something on the tab it
                    // was linked to; leaving that tab drops it.
                    next.delete('album')
                    return next
                  })}
                  data={[
                    { label: "Today's Spin", value: 'spin' },
                    { label: 'Review History', value: 'history' },
                    ...(user ? [{ label: 'My Nominations', value: 'nominations' }] : []),
                    { label: 'Group Info', value: 'info' },
                  ]}
                  styles={{ root: { background: 'transparent' } }}
                />
              </ScrollArea>
            </Box>

            {tab === 'spin' && <TodaysSpin groupId={gid} group={group} />}

            {tab === 'history' && (
              <ScrollArea>
                <ReviewHistory
                  groupId={gid}
                  albums={historyAlbums}
                  members={members}
                  isLoading={albumsLoading || membersLoading}
                  allowGuessing={group?.settings?.allow_guessing ?? true}
                  focusAlbumId={focusAlbumId}
                  onCloseReview={clearFocusAlbum}
                />
              </ScrollArea>
            )}

            {tab === 'info' && group && <GroupInfo group={group} />}
            {tab === 'info' && groupLoading && <Skeleton h={300} radius="md" />}

            {tab === 'nominations' && user && <MyNominations groupId={gid} />}
          </>
        )}
      </Stack>

      {group && isMember && (
        <>
          <LeaveGroupModal
            groupId={gid}
            groupName={group.name}
            isLastMember={members.length === 1}
            opened={leaveOpened}
            onClose={closeLeave}
          />
          {canInvite && (
            <InviteUserModal groupId={gid} opened={inviteOpened} onClose={closeInvite} />
          )}
          {isRecapEligible(group) && <RecapPopup groupId={gid} />}
        </>
      )}

      {/* The action stack and the chat overlay both want the bottom-right
          corner. On desktop the stack steps aside so both stay reachable; on
          mobile the overlay is a full-width sheet, so the stack stands down and
          the panel's own close button is the way back out. */}
      {isMember && !(chatOpen && isMobile) && (
        <FloatingActionStack
          right={chatOpen ? 420 : EDGE_GAP}
          // Chat stays in the corner regardless: it carries its own unread dot
          // and is the action reached for most. Only the rest fold away.
          pinned={
            <Tooltip label={chatTooltip} position="left">
              {/* A plain dot, not a count: the only thing worth conveying is
                  whether there is anything new. An exact number invites reading
                  it as a to-do list, and it would be wrong the moment someone
                  reads on another device. */}
              <Indicator
                disabled={!hasUnreadChat}
                size={16}
                offset={6}
                color="violet"
                withBorder
                // The pulse is what actually catches the eye — a static dot
                // beside the page's other violet controls was easy to miss.
                processing
              >
                <ActionIcon
                  size="xl"
                  radius="xl"
                  variant={chatOpen ? 'filled' : 'default'}
                  color="violet"
                  onClick={() => setChatOpen(!chatOpen)}
                  aria-label={chatOpen ? 'Hide chat' : 'Open group chat'}
                >
                  <IconMessageCircle size={22} />
                </ActionIcon>
              </Indicator>
            </Tooltip>
          }
          attention={priorityPickReady}
        >
          {priorityPickEnabled && <PriorityPickButton groupId={gid} />}
          <Tooltip label={canNominate ? 'Nominate an album' : nominateTooltip} position="left">
            <ActionIcon
              size="xl"
              radius="xl"
              variant={canNominate ? 'filled' : 'light'}
              color="violet"
              onClick={canNominate ? openNominate : undefined}
              aria-label="Nominate album"
              style={canNominate ? undefined : { cursor: 'not-allowed', opacity: 0.5 }}
            >
              <IconPlus size={22} />
            </ActionIcon>
          </Tooltip>
        </FloatingActionStack>
      )}

      {isMember && (
        <AlbumSearchModal groupId={gid} opened={nominateOpened} onClose={closeNominate} />
      )}

      {group && isMember && (
        <ChatOverlay
          group={group}
          members={members}
          opened={chatOpen}
          onClose={() => setChatOpen(false)}
        />
      )}
    </AppShell>
  )
}
