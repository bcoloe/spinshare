import { useMemo, useState } from 'react'
import {
  Avatar,
  Badge,
  Button,
  Card,
  Center,
  Group,
  Image,
  Modal,
  Popover,
  RingProgress,
  ScrollArea,
  Stack,
  Text,
  TextInput,
  ThemeIcon,
  Tooltip,
  UnstyledButton,
} from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { notifications } from '@mantine/notifications'
import { IconBolt, IconSearch } from '@tabler/icons-react'

import { useGroupAlbums } from '../../hooks/useAlbums'
import {
  useClearPriorityPick,
  useParticipation,
  useSetPriorityPick,
} from '../../hooks/useGroups'
import { useAuth } from '../../hooks/useAuth'
import { ApiError } from '../../services/apiClient'
import type { GroupAlbumResponse } from '../../types/album'

interface Props {
  groupId: number
}

/** Format a 1-based queue place as an ordinal, e.g. 2 → "2nd", 3 → "3rd". */
function ordinal(n: number): string {
  const mod100 = n % 100
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`
  switch (n % 10) {
    case 1:
      return `${n}st`
    case 2:
      return `${n}nd`
    case 3:
      return `${n}rd`
    default:
      return `${n}th`
  }
}

// Sized to sit beside the 44px floating action buttons: the ring's outer edge
// is a little larger so the fill reads, the centre button a little smaller.
const RING_SIZE = 52
const RING_THICKNESS = 4
const RING_INNER = RING_SIZE - RING_THICKNESS * 2 - 4

const compareText = (a: string, b: string) =>
  a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })

/**
 * Floating priority-pick control. The ring fills as the member publishes
 * reviews; once full, the button in its centre opens a picker to promote one of
 * their pending nominations to the front of the daily draw. A queued pick shows
 * its cover in the centre and stays changeable until the next draw renders it.
 */
export default function PriorityPickButton({ groupId }: Props) {
  const { user } = useAuth()
  const { data: participation } = useParticipation(groupId)
  const { data: allAlbums = [] } = useGroupAlbums(groupId)
  const setPriorityPick = useSetPriorityPick(groupId)
  const clearPriorityPick = useClearPriorityPick(groupId)
  const [opened, { open, close }] = useDisclosure(false)
  const [query, setQuery] = useState('')
  const [popoverOpened, setPopoverOpened] = useState(false)

  const openPicker = () => {
    setQuery('')
    open()
  }

  // Listed alphabetically by artist (then title) so a member's albums by the same
  // artist sit together and any one is quick to find.
  const myPending = useMemo(
    () =>
      allAlbums
        .filter(
          (ga) =>
            ga.status === 'pending' &&
            user?.id !== undefined &&
            ga.nominator_user_ids.includes(user.id),
        )
        .sort(
          (a, b) =>
            compareText(a.album.artist, b.album.artist) ||
            compareText(a.album.title, b.album.title),
        ),
    [allAlbums, user],
  )

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return myPending
    return myPending.filter(
      (ga) =>
        ga.album.title.toLowerCase().includes(needle) ||
        ga.album.artist.toLowerCase().includes(needle),
    )
  }, [myPending, query])

  // Feature disabled for this group (global/dealer/unset) — render nothing.
  if (!participation || participation.threshold == null) return null

  const { threshold, credits, can_pick, pending_pick, queue_position, queue_size } = participation
  const pct = Math.min(100, Math.round((credits / threshold) * 100))
  const isNext = queue_position === 1

  const handlePick = async (ga: GroupAlbumResponse) => {
    try {
      await setPriorityPick.mutateAsync(ga.id)
      close()
      notifications.show({
        color: 'green',
        message: `"${ga.album.title}" is next up on the draw`,
      })
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Could not promote nomination'
      notifications.show({ color: 'red', message })
    }
  }

  const handleCancel = async () => {
    try {
      await clearPriorityPick.mutateAsync()
      setPopoverOpened(false)
      notifications.show({ color: 'gray', message: 'Priority pick cancelled' })
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Could not cancel priority pick'
      notifications.show({ color: 'red', message })
    }
  }

  const remaining = threshold - credits
  const statusLabel = pending_pick
    ? `Priority pick: ${pending_pick.album.title}, ${isNext ? 'next up' : `${ordinal(queue_position ?? 0)} in queue`}`
    : can_pick
      ? 'Choose priority album'
      : `Priority pick: ${credits} of ${threshold} reviews`

  // The ring is the meter; the button in its centre is the action. Ready state
  // opens the picker straight away; the other two states explain themselves in
  // a popover, since a tooltip never shows on a touch screen.
  const center = pending_pick ? (
    <Avatar
      src={pending_pick.album.cover_url}
      alt={pending_pick.album.title}
      size={RING_INNER}
      radius="xl"
      color="yellow"
    >
      <IconBolt size={20} />
    </Avatar>
  ) : (
    <ThemeIcon
      size={RING_INNER}
      radius="xl"
      variant={can_pick ? 'filled' : 'default'}
      color="orange.7"
      className={can_pick ? 'priority-pick-ready' : undefined}
    >
      <IconBolt size={20} style={can_pick ? undefined : { opacity: 0.5 }} />
    </ThemeIcon>
  )

  const ring = (
    <RingProgress
      size={RING_SIZE}
      thickness={RING_THICKNESS}
      roundCaps
      rootColor="dark.4"
      sections={[{ value: pct, color: 'yellow.6' }]}
      label={<Center>{center}</Center>}
    />
  )

  const tooltip = pending_pick
    ? isNext
      ? 'Your priority pick is next up'
      : `Your priority pick is ${ordinal(queue_position ?? 0)} in queue`
    : can_pick
      ? myPending.length === 0
        ? 'Priority pick ready — nominate an album first'
        : 'Priority pick ready — send a nomination to the front of the line'
      : `Priority pick: ${credits} / ${threshold} reviews`

  return (
    <>
      <Popover
        opened={popoverOpened}
        onChange={setPopoverOpened}
        position="top-end"
        width={280}
        shadow="md"
        withArrow
      >
        <Popover.Target>
          <Tooltip label={tooltip} position="top" disabled={popoverOpened}>
            <UnstyledButton
              aria-label={statusLabel}
              onClick={() => {
                if (can_pick && !pending_pick) {
                  if (myPending.length > 0) openPicker()
                  return
                }
                setPopoverOpened((o) => !o)
              }}
              style={{
                borderRadius: '50%',
                cursor: can_pick && !pending_pick && myPending.length === 0 ? 'not-allowed' : 'pointer',
              }}
            >
              {ring}
            </UnstyledButton>
          </Tooltip>
        </Popover.Target>
        <Popover.Dropdown>
          {pending_pick ? (
            <Stack gap="xs">
              <Group gap="sm" wrap="nowrap">
                <Image
                  src={pending_pick.album.cover_url}
                  w={40}
                  h={40}
                  radius="sm"
                  alt={pending_pick.album.title}
                />
                <div style={{ minWidth: 0 }}>
                  <Text size="sm" fw={500} lineClamp={1}>
                    {pending_pick.album.title}
                  </Text>
                  <Text size="xs" c="dimmed" lineClamp={1}>
                    {pending_pick.album.artist}
                  </Text>
                </div>
              </Group>
              <Group gap={6}>
                <Badge
                  color={isNext ? 'yellow' : 'gray'}
                  variant="light"
                  leftSection={<IconBolt size={12} />}
                >
                  {isNext ? 'Next up' : `${ordinal(queue_position ?? 0)} in queue`}
                </Badge>
              </Group>
              <Text size="xs" c="dimmed">
                {isNext
                  ? 'First in line — drawn on the next spin. Change or cancel until then.'
                  : `${ordinal(queue_position ?? 0)} of ${queue_size} in the priority queue. Picks are drawn in order; changing your album keeps your place.`}
              </Text>
              <Group gap="xs">
                <Button
                  size="compact-xs"
                  variant="default"
                  onClick={() => {
                    setPopoverOpened(false)
                    openPicker()
                  }}
                  disabled={myPending.length <= 1 || clearPriorityPick.isPending}
                >
                  Change
                </Button>
                <Button
                  size="compact-xs"
                  variant="subtle"
                  color="red"
                  onClick={handleCancel}
                  loading={clearPriorityPick.isPending}
                >
                  Cancel
                </Button>
              </Group>
            </Stack>
          ) : (
            <Stack gap={6}>
              <Group justify="space-between">
                <Group gap={6}>
                  <IconBolt size={16} />
                  <Text fw={600} size="sm">
                    Priority pick
                  </Text>
                </Group>
                <Text size="sm" c="dimmed">
                  {credits} / {threshold} reviews
                </Text>
              </Group>
              <Text size="xs" c="dimmed">
                Publish {remaining} more review{remaining === 1 ? '' : 's'} to send one of your
                nominations to the front of the daily draw.
              </Text>
            </Stack>
          )}
        </Popover.Dropdown>
      </Popover>

      <Modal opened={opened} onClose={close} title="Promote a nomination" centered>
        <Text size="sm" c="dimmed" mb="sm">
          The album you choose jumps to the front of the next daily draw. Nothing is spent until it
          is drawn, so you can change or cancel your pick any time before then.
        </Text>
        <TextInput
          mb="sm"
          placeholder="Filter by album or artist"
          leftSection={<IconSearch size={16} />}
          value={query}
          onChange={(event) => setQuery(event.currentTarget.value)}
          aria-label="Filter nominations"
        />
        <ScrollArea.Autosize mah={360}>
          <Stack gap="xs">
            {filtered.length === 0 && (
              <Text size="sm" c="dimmed" ta="center" py="md">
                No nominations match "{query.trim()}"
              </Text>
            )}
            {filtered.map((ga) => {
              // Co-nominated albums are listed under the earliest nominator's row, so
              // the queued pick (always the caller's own row) is matched by album.
              const isCurrent = ga.album_id === pending_pick?.album_id
              return (
                <UnstyledButton
                  key={ga.id}
                  onClick={() => handlePick(ga)}
                  disabled={setPriorityPick.isPending || isCurrent}
                >
                  <Card withBorder radius="sm" padding="xs">
                    <Group gap="sm" justify="space-between">
                      <Group gap="sm" style={{ minWidth: 0 }}>
                        <Image src={ga.album.cover_url} w={40} h={40} radius="sm" alt={ga.album.title} />
                        <div style={{ minWidth: 0 }}>
                          <Text size="sm" fw={500} lineClamp={1}>
                            {ga.album.title}
                          </Text>
                          <Text size="xs" c="dimmed" lineClamp={1}>
                            {ga.album.artist}
                          </Text>
                        </div>
                      </Group>
                      {isCurrent && (
                        <Badge color="yellow" variant="light" size="sm">
                          Current
                        </Badge>
                      )}
                    </Group>
                  </Card>
                </UnstyledButton>
              )
            })}
          </Stack>
        </ScrollArea.Autosize>
      </Modal>
    </>
  )
}
