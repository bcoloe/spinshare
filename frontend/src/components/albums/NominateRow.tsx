import { Button, Group, Image, Text } from '@mantine/core'

const COVER_FALLBACK =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='44' height='44'%3E%3Crect width='44' height='44' fill='%23373A40'/%3E%3C/svg%3E"

interface Props {
  title: string
  artist: string
  coverUrl: string | null
  nominated: boolean
  disabled: boolean
  loading: boolean
  onNominate: () => void
}

/** One album in the nominate modal: cover, title, artist and a Nominate button. */
export default function NominateRow({
  title,
  artist,
  coverUrl,
  nominated,
  disabled,
  loading,
  onNominate,
}: Props) {
  return (
    <Group justify="space-between" wrap="nowrap">
      <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
        <Image src={coverUrl ?? undefined} w={44} h={44} radius="sm" fallbackSrc={COVER_FALLBACK} />
        <div style={{ minWidth: 0 }}>
          <Text size="sm" fw={500} lineClamp={1}>{title}</Text>
          <Text size="xs" c="dimmed" lineClamp={1}>{artist}</Text>
        </div>
      </Group>
      <Button
        size="xs"
        variant={nominated ? 'filled' : 'light'}
        color={nominated ? 'green' : 'violet'}
        disabled={nominated || disabled}
        loading={loading}
        onClick={onNominate}
        style={{ flexShrink: 0 }}
      >
        {nominated ? 'Nominated' : 'Nominate'}
      </Button>
    </Group>
  )
}
