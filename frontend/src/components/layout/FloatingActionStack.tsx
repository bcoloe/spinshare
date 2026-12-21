import type { ReactNode } from 'react'
import { ActionIcon, Affix, Indicator, Stack, Tooltip, Transition } from '@mantine/core'
import { useLocalStorage } from '@mantine/hooks'
import { IconChevronDown, IconChevronUp } from '@tabler/icons-react'
import { useFooterOffset } from '../../hooks/useFooterOffset'

export const EDGE_GAP = 24
const STORAGE_KEY = 'spinshare:floating-actions-collapsed'

interface Props {
  /** Actions the member can tuck away, top to bottom. */
  children: ReactNode
  /** Action that stays visible in the corner whatever the collapse state. */
  pinned?: ReactNode
  /**
   * Something among the collapsed actions wants attention (e.g. a ready
   * priority pick). Shown as a dot on the toggle so collapsing never hides it.
   */
  attention?: boolean
  /** Distance from the right edge, e.g. to step aside for the chat panel. */
  right?: number
}

/**
 * Floating actions in the bottom-right corner, stacked vertically so they take
 * one narrow strip of the screen rather than a widening band along the bottom.
 *
 * The pinned action sits in the corner; above it, a toggle folds away the rest.
 * Open by default; a member's choice to collapse is remembered per device.
 */
export default function FloatingActionStack({
  children,
  pinned,
  attention = false,
  right = EDGE_GAP,
}: Props) {
  const footerOffset = useFooterOffset()
  const [collapsed, setCollapsed] = useLocalStorage<boolean>({
    key: STORAGE_KEY,
    defaultValue: false,
    getInitialValueInEffect: false,
  })
  const toggleLabel = collapsed ? 'Show actions' : 'Hide actions'

  return (
    <Affix position={{ bottom: footerOffset + EDGE_GAP, right }}>
      <Stack gap="sm" align="center">
        <Transition mounted={!collapsed} transition="slide-up" duration={150}>
          {(styles) => (
            <Stack gap="sm" align="center" style={styles}>
              {children}
            </Stack>
          )}
        </Transition>

        <Tooltip label={toggleLabel} position="left">
          <Indicator
            disabled={!collapsed || !attention}
            size={10}
            offset={3}
            color="orange"
            withBorder
            processing
          >
            <ActionIcon
              size="md"
              radius="xl"
              variant="default"
              aria-label={toggleLabel}
              aria-expanded={!collapsed}
              onClick={() => setCollapsed(!collapsed)}
            >
              {collapsed ? <IconChevronUp size={16} /> : <IconChevronDown size={16} />}
            </ActionIcon>
          </Indicator>
        </Tooltip>

        {pinned}
      </Stack>
    </Affix>
  )
}
