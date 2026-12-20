import { useId, type ReactNode } from 'react'
import { Collapse, Group, Title, UnstyledButton } from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { IconChevronDown } from '@tabler/icons-react'

interface Props {
  title: string
  /** Shown beside the title, e.g. a count badge. */
  badge?: ReactNode
  defaultOpen?: boolean
  children: ReactNode
}

/** A titled page section whose body expands and collapses from its header. */
export default function CollapsibleSection({ title, badge, defaultOpen = false, children }: Props) {
  const [opened, { toggle }] = useDisclosure(defaultOpen)
  const bodyId = useId()

  return (
    <div>
      <UnstyledButton onClick={toggle} aria-expanded={opened} aria-controls={bodyId} w="100%">
        <Group justify="space-between" wrap="nowrap">
          <Group gap="xs">
            <Title order={5}>{title}</Title>
            {badge}
          </Group>
          <IconChevronDown
            size={18}
            style={{
              transform: opened ? 'rotate(180deg)' : 'none',
              transition: 'transform 150ms ease',
            }}
          />
        </Group>
      </UnstyledButton>
      <Collapse in={opened} id={bodyId}>
        <div style={{ paddingTop: 'var(--mantine-spacing-sm)' }}>{children}</div>
      </Collapse>
    </div>
  )
}
