import { Button, Group, Modal, Text } from '@mantine/core'

export interface SubmittedReview {
  isFirstReview: boolean
}

interface Props {
  /** The review just submitted; null keeps the modal closed. */
  submitted: SubmittedReview | null
  onClose: () => void
  /** Takes the member to the group's reviews of the album. */
  onViewReviews: () => void
  viewLabel?: string
}

/** Confirms a submitted review and offers the way to the rest of the group's reviews. */
export default function ReviewSubmittedModal({
  submitted,
  onClose,
  onViewReviews,
  viewLabel = 'View group review history',
}: Props) {
  return (
    <Modal
      opened={!!submitted}
      onClose={onClose}
      title={submitted?.isFirstReview ? '🎉 First to review!' : 'Review submitted'}
      centered
    >
      <Text size="sm" mb="lg">
        {submitted?.isFirstReview
          ? "You're the first person in the group to review this album."
          : 'Your review has been saved.'}
      </Text>
      <Group justify="flex-end">
        <Button variant="default" onClick={onClose}>
          {submitted?.isFirstReview ? 'Nice!' : 'Close'}
        </Button>
        <Button onClick={onViewReviews}>{viewLabel}</Button>
      </Group>
    </Modal>
  )
}
