import { Anchor, type AnchorProps } from '@mantine/core'
import { Link } from 'react-router-dom'
import { artistPath } from '../../utils/artistPath'

interface Props extends AnchorProps {
  artist: string
}

/**
 * An artist name that routes to the artist's overview page.
 *
 * Click events stop propagating so the link can sit inside clickable rows and
 * cards (e.g. review history) without also triggering the row's own action.
 *
 * The link is only as wide as the name. lineClamp makes it a block, which would
 * otherwise stretch it across the row and steal clicks meant for the row.
 */
export default function ArtistLink({ artist, c = 'dimmed', w = 'fit-content', maw = '100%', ...anchorProps }: Props) {
  return (
    <Anchor
      component={Link}
      to={artistPath(artist)}
      c={c}
      w={w}
      maw={maw}
      underline="hover"
      onClick={(e) => e.stopPropagation()}
      {...anchorProps}
    >
      {artist}
    </Anchor>
  )
}
