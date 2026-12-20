import { useEffect, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ActionIcon, Badge, Button, Divider, Group, Modal, SimpleGrid, Skeleton, Stack, Text, Title, Tooltip } from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { notifications } from '@mantine/notifications'
import { IconListDetails, IconSparkles, IconX } from '@tabler/icons-react'
import { ApiError } from '../../services/apiClient'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from 'recharts'
import ChartCarousel from '../profile/ChartCarousel'
import CollapsibleSection from '../common/CollapsibleSection'
import GroupAlbumHighlights from './GroupAlbumHighlights'
import MemberList from './MemberList'
import WeeklyRecap from './WeeklyRecap'
import { useGroupStats, useGroupPendingInvitations, useRevokeInvitation } from '../../hooks/useGroups'
import { useGroupRecaps } from '../../hooks/useRecaps'
import { isRecapEligible } from '../../utils/recaps'
import type { GroupDetailResponse, GuessHistogramBucket, MemberGuessAccuracyItem } from '../../types/group'

// 20 visually distinct colors — enough headroom for any realistic group size.
const MEMBER_COLORS = [
  '#7950f2', '#228be6', '#12b886', '#f03e3e', '#fd7e14',
  '#fab005', '#74c0fc', '#63e6be', '#ffa8a8', '#e599f7',
  '#a9e34b', '#ff6b6b', '#4dabf7', '#38d9a9', '#fcc419',
  '#f06595', '#845ef7', '#339af0', '#20c997', '#e67700',
]
const OUTSIDE_GROUP_COLOR = '#5c5f66'

const HISTOGRAM_COLORS = [
  '#f03e3e', '#fd7e14', '#fd7e14', '#fab005', '#fab005',
  '#94d82d', '#94d82d', '#40c057', '#40c057', '#2f9e44',
]

interface MemberPieProps {
  data: { username: string; count: number }[]
  colorMap: Record<string, string>
}

function MemberPieChart({ data, colorMap }: MemberPieProps) {
  return (
    <ResponsiveContainer width="100%" height={260}>
      <PieChart margin={{ top: 24, right: 24, bottom: 24, left: 24 }}>
        <Pie
          data={data}
          dataKey="count"
          nameKey="username"
          cx="50%"
          cy="50%"
          outerRadius={78}
          label={({ name, percent }) => `${name} ${((percent ?? 0) * 100).toFixed(0)}%`}
          labelLine
        >
          {data.map((entry, i) => (
            <Cell key={i} fill={colorMap[entry.username] ?? OUTSIDE_GROUP_COLOR} />
          ))}
        </Pie>
        <RechartsTooltip
          formatter={(value) => [`${value} album${value !== 1 ? 's' : ''}`, 'Albums']}
          contentStyle={{ background: 'var(--mantine-color-dark-7)', border: '1px solid var(--mantine-color-dark-4)', borderRadius: 4, fontSize: 13 }}
          labelStyle={{ color: '#c1c2c5' }}
          itemStyle={{ color: '#c1c2c5' }}
        />
      </PieChart>
    </ResponsiveContainer>
  )
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

interface StatCardProps {
  label: string
  value: string | number
}

function StatCard({ label, value }: StatCardProps) {
  return (
    <Stack
      gap={4}
      p="md"
      style={{ border: '1px solid var(--mantine-color-dark-4)', borderRadius: 8 }}
    >
      <Text size="xl" fw={700}>{value}</Text>
      <Text size="xs" c="dimmed">{label}</Text>
    </Stack>
  )
}

interface GuessHistogramChartProps {
  data: GuessHistogramBucket[]
}

function GuessHistogramChart({ data }: GuessHistogramChartProps) {
  return (
    <ResponsiveContainer width="100%" height={180}>
      <BarChart data={data} barCategoryGap="15%">
        <CartesianGrid strokeDasharray="3 3" stroke="var(--mantine-color-dark-4)" vertical={false} />
        <XAxis dataKey="label" tick={{ fontSize: 10, fill: 'var(--mantine-color-dimmed)' }} axisLine={false} tickLine={false} interval={0} />
        <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: 'var(--mantine-color-dimmed)' }} axisLine={false} tickLine={false} width={24} />
        <RechartsTooltip
          formatter={(value) => [`${value} album${value !== 1 ? 's' : ''}`, 'Albums']}
          contentStyle={{ background: 'var(--mantine-color-dark-7)', border: '1px solid var(--mantine-color-dark-4)', borderRadius: 4, fontSize: 13 }}
          labelStyle={{ color: '#c1c2c5' }}
          itemStyle={{ color: '#c1c2c5' }}
          cursor={{ fill: 'var(--mantine-color-dark-5)' }}
        />
        <Bar dataKey="count" radius={[4, 4, 0, 0]}>
          {data.map((_, i) => (
            <Cell key={i} fill={HISTOGRAM_COLORS[i % HISTOGRAM_COLORS.length]} />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  )
}

interface MemberGuessAccuracyChartProps {
  data: MemberGuessAccuracyItem[]
}

function MemberGuessAccuracyChart({ data }: MemberGuessAccuracyChartProps) {
  const chartData = [...data]
    .sort((a, b) => b.accuracy - a.accuracy)
    .map((d) => ({
      username: d.username,
      pct: Math.round(d.accuracy * 100),
      correct: d.correct_guesses,
      total: d.total_guesses,
    }))
  return (
    <ResponsiveContainer width="100%" height={Math.max(160, chartData.length * 40)}>
      <BarChart data={chartData} layout="vertical" barCategoryGap="25%">
        <CartesianGrid strokeDasharray="3 3" stroke="var(--mantine-color-dark-4)" horizontal={false} />
        <XAxis
          type="number"
          domain={[0, 100]}
          tickFormatter={(v) => `${v}%`}
          tick={{ fontSize: 11, fill: 'var(--mantine-color-dimmed)' }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          type="category"
          dataKey="username"
          width={90}
          tick={{ fontSize: 12, fill: 'var(--mantine-color-dimmed)' }}
          axisLine={false}
          tickLine={false}
        />
        <RechartsTooltip
          formatter={(value, _name, props) =>
            [`${value}% (${props.payload.correct} / ${props.payload.total} correct)`, 'Accuracy']
          }
          contentStyle={{ background: 'var(--mantine-color-dark-7)', border: '1px solid var(--mantine-color-dark-4)', borderRadius: 4, fontSize: 13 }}
          labelStyle={{ color: '#c1c2c5' }}
          itemStyle={{ color: '#c1c2c5' }}
          cursor={{ fill: 'var(--mantine-color-dark-5)' }}
        />
        <Bar dataKey="pct" radius={[0, 4, 4, 0]} fill="#7950f2" />
      </BarChart>
    </ResponsiveContainer>
  )
}

interface Props {
  group: GroupDetailResponse
}

export default function GroupInfo({ group }: Props) {
  const navigate = useNavigate()
  const { data: stats, isLoading: statsLoading } = useGroupStats(group.id)

  const canManage =
    group.current_user_role === 'owner' || group.current_user_role === 'admin'

  const { data: pendingInvitations = [] } = useGroupPendingInvitations(group.id, canManage)
  const revokeInvitation = useRevokeInvitation(group.id)

  const recapEligible = isRecapEligible(group)
  const { data: recaps } = useGroupRecaps(group.id, recapEligible)
  const hasRecaps = recapEligible && !!recaps && recaps.length > 0
  const [recapOpened, { open: openRecap, close: closeRecap }] = useDisclosure()
  const [searchParams, setSearchParams] = useSearchParams()

  // Auto-open the recap overlay when arriving from the group's recap pop-up
  // "View recap" action (?recap=open), then strip the param so a refresh or reopen
  // doesn't force it open again.
  useEffect(() => {
    if (hasRecaps && searchParams.get('recap')) {
      openRecap()
      const next = new URLSearchParams(searchParams)
      next.delete('recap')
      setSearchParams(next, { replace: true })
    }
  }, [hasRecaps, searchParams, openRecap, setSearchParams])

  const handleRevokeInvitation = async (invitationId: number, email: string) => {
    try {
      await revokeInvitation.mutateAsync(invitationId)
      notifications.show({ color: 'green', message: `Invitation to ${email} cancelled` })
    } catch (err) {
      const message = err instanceof ApiError ? err.message : 'Could not cancel invitation'
      notifications.show({ color: 'red', message })
    }
  }

  // Build a stable username → color map by sorting all member names
  // alphabetically and assigning palette slots in order. This guarantees:
  //   • no two members share a color (up to palette size)
  //   • the same person gets the same color across all charts
  const memberColorMap = useMemo((): Record<string, string> => {
    const names = new Set<string>()
    stats?.albums_per_member.forEach(d => { if (d.username !== 'Outside Group') names.add(d.username) })
    stats?.selected_per_member.forEach(d => { if (d.username !== 'Outside Group') names.add(d.username) })
    const map: Record<string, string> = { 'Outside Group': OUTSIDE_GROUP_COLOR }
    ;[...names].sort().forEach((name, i) => { map[name] = MEMBER_COLORS[i % MEMBER_COLORS.length] })
    return map
  }, [stats?.albums_per_member, stats?.selected_per_member])

  const canManageCatalog = canManage

  return (
    <Stack gap="xl">
      {hasRecaps && (
        <>
          <div>
            <Group justify="space-between" align="center" wrap="wrap" gap="sm">
              <div>
                <Title order={5}>Weekly Recap</Title>
                <Text size="sm" c="dimmed">See how the group's week played out.</Text>
              </div>
              <Button
                variant="light"
                color="violet"
                leftSection={<IconSparkles size={16} />}
                onClick={openRecap}
              >
                View weekly recap
              </Button>
            </Group>
          </div>

          <Modal
            opened={recapOpened}
            onClose={closeRecap}
            title={
              <Group gap="xs">
                <IconSparkles size={18} />
                <Text fw={600}>Weekly Recap · {group.name}</Text>
              </Group>
            }
            size="xl"
            centered
          >
            <WeeklyRecap groupId={group.id} />
          </Modal>

          <Divider />
        </>
      )}

      <div>
        <Title order={5} mb="sm">Group Stats</Title>
        {statsLoading ? (
          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="md">
            {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} h={80} radius="md" />)}
          </SimpleGrid>
        ) : (
          <SimpleGrid cols={{ base: 2, sm: 4 }} spacing="md">
            <StatCard label="Members" value={stats?.member_count ?? group.member_count} />
            <StatCard label="Albums Added" value={stats?.albums_added ?? '—'} />
            <StatCard label="Albums Reviewed" value={stats?.albums_reviewed ?? '—'} />
            <StatCard
              label="Formed"
              value={stats?.formed_at ? formatDate(stats.formed_at) : '—'}
            />
          </SimpleGrid>
        )}
      </div>

      <Divider />

      <CollapsibleSection title="Album Highlights" defaultOpen>
        <GroupAlbumHighlights groupId={group.id} />
      </CollapsibleSection>

      <Divider />

      <div>
        <Title order={5} mb="sm">Charts</Title>
        <ChartCarousel
          slides={[
            {
              title: 'Nominations per Member',
              loading: statsLoading,
              empty: !stats?.albums_per_member.length,
              emptyMessage: 'No albums added yet.',
              chart: <MemberPieChart data={stats?.albums_per_member ?? []} colorMap={memberColorMap} />,
            },
            {
              title: 'Selected per Member',
              loading: statsLoading,
              empty: !stats?.selected_per_member.length,
              emptyMessage: 'No albums selected yet.',
              chart: <MemberPieChart data={stats?.selected_per_member ?? []} colorMap={memberColorMap} />,
            },
            {
              title: 'Albums by Decade',
              loading: statsLoading,
              empty: !stats?.decade_breakdown.length,
              emptyMessage: 'No albums added yet.',
              chart: (
                <ResponsiveContainer width="100%" height={180}>
                  <BarChart data={stats?.decade_breakdown} barCategoryGap="30%">
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--mantine-color-dark-4)" vertical={false} />
                    <XAxis dataKey="decade" tick={{ fontSize: 12, fill: 'var(--mantine-color-dimmed)' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: 'var(--mantine-color-dimmed)' }} axisLine={false} tickLine={false} width={24} />
                    <RechartsTooltip
                      formatter={(value) => [`${value} album${value !== 1 ? 's' : ''}`, 'Albums']}
                      contentStyle={{ background: 'var(--mantine-color-dark-7)', border: '1px solid var(--mantine-color-dark-4)', borderRadius: 4, fontSize: 13 }}
                      labelStyle={{ color: '#c1c2c5' }}
                      itemStyle={{ color: '#c1c2c5' }}
                      cursor={{ fill: 'var(--mantine-color-dark-5)' }}
                    />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]}>
                      {(stats?.decade_breakdown ?? []).map((_, i) => (
                        <Cell key={i} fill={MEMBER_COLORS[i % MEMBER_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              ),
            },
            {
              title: 'Guess Accuracy Distribution',
              loading: statsLoading,
              empty: !(stats?.guess_histogram ?? []).some((b) => b.count > 0),
              emptyMessage: 'No guesses submitted yet.',
              chart: <GuessHistogramChart data={stats?.guess_histogram ?? []} />,
            },
            {
              title: 'Member Guess Accuracy',
              loading: statsLoading,
              empty: !(stats?.member_guess_accuracy ?? []).length,
              emptyMessage: 'No guesses submitted yet.',
              chart: <MemberGuessAccuracyChart data={stats?.member_guess_accuracy ?? []} />,
            },
          ]}
        />
      </div>

      <Divider />

      <CollapsibleSection
        title="Members"
        badge={
          <Badge size="sm" variant="light" color="violet">
            {stats?.member_count ?? group.member_count}
          </Badge>
        }
      >
        <MemberList group={group} />
      </CollapsibleSection>

      {canManage && pendingInvitations.length > 0 && (
        <>
          <Divider />
          <div>
            <Group gap="xs" mb="sm">
              <Title order={5}>Pending Invitations</Title>
              <Badge size="sm" variant="light" color="violet">{pendingInvitations.length}</Badge>
            </Group>
            <Stack gap="xs">
              {pendingInvitations.map((inv) => (
                <Group key={inv.id} justify="space-between" wrap="nowrap">
                  <Text size="sm">{inv.invited_email}</Text>
                  <Group gap="sm" wrap="nowrap">
                    <Text size="xs" c="dimmed" style={{ whiteSpace: 'nowrap' }}>
                      invited by {inv.inviter_username} · expires{' '}
                      {new Date(inv.expires_at).toLocaleDateString()}
                    </Text>
                    <Tooltip label="Cancel invitation" withArrow position="left">
                      <ActionIcon
                        size="sm"
                        variant="subtle"
                        color="red"
                        onClick={() => handleRevokeInvitation(inv.id, inv.invited_email)}
                        loading={revokeInvitation.isPending}
                      >
                        <IconX size={14} />
                      </ActionIcon>
                    </Tooltip>
                  </Group>
                </Group>
              ))}
            </Stack>
          </div>
        </>
      )}

      {canManageCatalog && (
        <>
          <Divider />
          <div>
            <Title order={5} mb="sm">Catalog</Title>
            <Text size="sm" c="dimmed" mb="sm">
              Manage nominations, review pending albums, and update statuses.
            </Text>
            <Button
              variant="light"
              leftSection={<IconListDetails size={16} />}
              onClick={() => navigate(`/groups/${group.id}/catalog`)}
            >
              Open catalog
            </Button>
          </div>
        </>
      )}
    </Stack>
  )
}
