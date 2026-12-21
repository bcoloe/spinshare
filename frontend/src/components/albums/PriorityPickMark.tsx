import { Badge, ThemeIcon, Tooltip } from '@mantine/core'
import { IconBolt } from '@tabler/icons-react'

interface Props {
  // `badge` for roomy spots like the spin card; `icon` for dense rows.
  variant?: 'badge' | 'icon'
}

const LABEL = 'Priority pick'
const EXPLANATION = 'A member spent their priority pick to send this album to the front of the draw'

/** Marks a drawn album that came from a member's priority pick, not a random draw. */
export default function PriorityPickMark({ variant = 'badge' }: Props) {
  if (variant === 'icon') {
    return (
      <Tooltip label={EXPLANATION} multiline w={220}>
        <ThemeIcon
          size={16}
          radius="xl"
          variant="light"
          color="yellow"
          aria-label={LABEL}
          role="img"
          style={{ flexShrink: 0 }}
        >
          <IconBolt size={11} />
        </ThemeIcon>
      </Tooltip>
    )
  }

  return (
    <Tooltip label={EXPLANATION} multiline w={220}>
      <Badge
        size="sm"
        variant="light"
        color="yellow"
        leftSection={<IconBolt size={12} />}
        style={{ cursor: 'default' }}
      >
        {LABEL}
      </Badge>
    </Tooltip>
  )
}
