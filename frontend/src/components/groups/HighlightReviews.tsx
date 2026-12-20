import { useMemo } from 'react'
import { Box, Collapse, Group, Text, UnstyledButton } from '@mantine/core'
import { useDisclosure } from '@mantine/hooks'
import { useQuery } from '@tanstack/react-query'
import { IconChevronDown } from '@tabler/icons-react'
import AlbumReviewsTable from '../albums/AlbumReviewsTable'
import { albumService } from '../../services/albumService'
import { useGroupMembers } from '../../hooks/useGroups'

interface Props {
  albumId: number
  groupId: number
  reviewCount: number
}

/**
 * Collapsed-by-default list of the group's reviews of one album. Reviews are
 * fetched only once expanded, and limited to current members so the list
 * agrees with the highlight's rating count.
 */
export default function HighlightReviews({ albumId, groupId, reviewCount }: Props) {
  const [opened, { toggle }] = useDisclosure(false)

  // Same key as the review history drawer, so either view warms the other.
  const { data: reviews = [], isLoading: reviewsLoading } = useQuery({
    queryKey: ['albums', albumId, 'reviews', groupId],
    queryFn: () => albumService.getAllReviews(albumId, groupId),
    enabled: opened,
  })
  const { data: members = [], isLoading: membersLoading } = useGroupMembers(groupId, opened)

  const memberReviews = useMemo(() => {
    const ids = new Set(members.map((m) => m.user_id))
    return reviews.filter((r) => ids.has(r.user_id))
  }, [reviews, members])

  return (
    <Box mt="sm" pt="xs" style={{ borderTop: '1px solid var(--mantine-color-dark-4)' }}>
      <UnstyledButton onClick={toggle} aria-expanded={opened} w="100%">
        <Group justify="space-between" wrap="nowrap">
          <Text size="xs" fw={600}>
            {opened ? 'Hide reviews' : `Show reviews (${reviewCount})`}
          </Text>
          <IconChevronDown
            size={14}
            style={{
              transform: opened ? 'rotate(180deg)' : 'none',
              transition: 'transform 150ms ease',
            }}
          />
        </Group>
      </UnstyledButton>
      <Collapse in={opened}>
        <Box pt="xs">
          {/* Expanding is the viewer's explicit reveal, so no spoiler guard. */}
          <AlbumReviewsTable
            reviews={memberReviews}
            loading={reviewsLoading || membersLoading}
            hidden={false}
          />
        </Box>
      </Collapse>
    </Box>
  )
}
