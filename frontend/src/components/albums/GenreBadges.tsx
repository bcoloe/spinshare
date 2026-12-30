import { Badge, Group, Text, Tooltip } from '@mantine/core'

interface Props {
  genres: string[]
  /** Badges shown before the rest are summarised as "+N" (full list in a tooltip). */
  max?: number
}

/** A single line of genre badges that never wraps; labels ellipsize on narrow rows. */
export default function GenreBadges({ genres, max = 3 }: Props) {
  if (genres.length === 0) return null
  const hidden = genres.slice(max)
  return (
    <Group gap={4} wrap="nowrap" style={{ overflow: 'hidden' }}>
      {genres.slice(0, max).map((g) => (
        <Badge key={g} size="xs" variant="light" color="violet" style={{ minWidth: 0 }}>
          {g}
        </Badge>
      ))}
      {hidden.length > 0 && (
        <Tooltip label={hidden.join(', ')} withArrow>
          <Text size="xs" c="dimmed" style={{ flexShrink: 0 }}>+{hidden.length}</Text>
        </Tooltip>
      )}
    </Group>
  )
}
