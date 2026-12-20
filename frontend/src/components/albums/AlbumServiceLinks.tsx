import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useMediaQuery } from '@mantine/hooks'
import { ActionIcon, Anchor, Button, Group, Popover, Stack, Text, Tooltip } from '@mantine/core'
import {
  IconBrandApple,
  IconBrandBandcamp,
  IconBrandSpotify,
  IconBrandWikipedia,
  IconBrandYoutubeFilled,
  IconDeviceDesktop,
  IconExternalLink,
  IconWorld,
} from '@tabler/icons-react'
import type { AlbumResponse } from '../../types/album'
import { getSpotifyOpenMode, spotifyAppUrl, spotifyWebUrl } from '../../utils/spotifyLinks'

type LinkedAlbum = Pick<
  AlbumResponse,
  'spotify_album_id' | 'apple_music_album_id' | 'youtube_music_id' | 'artist_url' | 'wikipedia_url'
>

interface Props {
  album: LinkedAlbum
  /** Extra items placed at the end of the row (e.g. a now-playing badge). */
  children?: ReactNode
}

/**
 * Circle sizing shared by every icon so the row reads as one set. On phones
 * the circles grow to 44px — the common minimum for a comfortable thumb
 * target — while desktop keeps the tighter 34px a mouse doesn't need.
 */
function useCircleSize() {
  const isMobile = useMediaQuery('(max-width: 768px)')
  return {
    isMobile,
    circle: { size: isMobile ? 'xl' : 'lg', radius: 'xl' } as const,
    iconSize: isMobile ? 22 : 18,
  }
}

const EXTERNAL = { target: '_blank', rel: 'noopener noreferrer' } as const
// Bandcamp's brand aqua; the logo sits on it in white.
const BANDCAMP_AQUA = '#1DA0C3'

/** Bandcamp pages live on artist.bandcamp.com (and the odd regional TLD). */
export function isBandcampUrl(url: string): boolean {
  try {
    return /(^|\.)bandcamp\.[a-z]+$/i.test(new URL(url).hostname)
  } catch {
    return false
  }
}

/**
 * One compact row of circular service links for an album.
 *
 * Spotify, Apple Music and Wikipedia always keep their slot — a missing link
 * shows as a disabled circle, which is what makes it visible and reportable.
 * YouTube Music and an artist URL appear only when present.
 *
 * Disabled circles use `data-disabled` rather than `disabled`: a truly
 * disabled element swallows pointer events, so its tooltip would never show.
 */
export default function AlbumServiceLinks({ album, children }: Props) {
  const { circle, iconSize } = useCircleSize()
  const appleMusicId = album.apple_music_album_id
  return (
    <Group gap="sm" wrap="wrap">
      <SpotifyLink albumId={album.spotify_album_id} />
      <Tooltip label={appleMusicId ? 'Apple Music' : 'Not found on Apple Music'}>
        <ActionIcon
          component="a"
          {...circle}
          variant="light"
          color="red"
          href={appleMusicId ? `https://music.apple.com/album/${appleMusicId}` : undefined}
          {...(appleMusicId ? EXTERNAL : {})}
          data-disabled={!appleMusicId || undefined}
          aria-label="Apple Music"
        >
          <IconBrandApple size={iconSize} />
        </ActionIcon>
      </Tooltip>
      {album.youtube_music_id && (
        <Tooltip label="YouTube Music">
          <ActionIcon
            component="a"
            {...circle}
            variant="white"
            color="red"
            href={`https://music.youtube.com/browse/${album.youtube_music_id}`}
            {...EXTERNAL}
            aria-label="YouTube Music"
          >
            {/* The filled glyph's play triangle is a cut-out, so it shows the
                white circle behind it — the logo's white-on-red look. */}
            <IconBrandYoutubeFilled size={iconSize} />
          </ActionIcon>
        </Tooltip>
      )}
      {album.artist_url && (isBandcampUrl(album.artist_url) ? (
        <Tooltip label="Bandcamp">
          <ActionIcon
            component="a"
            {...circle}
            variant="filled"
            color={BANDCAMP_AQUA}
            href={album.artist_url}
            {...EXTERNAL}
            aria-label="Bandcamp"
          >
            <IconBrandBandcamp size={iconSize} />
          </ActionIcon>
        </Tooltip>
      ) : (
        <Tooltip label="Open URL">
          <ActionIcon
            component="a"
            {...circle}
            variant="light"
            color="gray"
            href={album.artist_url}
            {...EXTERNAL}
            aria-label="Open URL"
          >
            <IconExternalLink size={iconSize} />
          </ActionIcon>
        </Tooltip>
      ))}
      <Tooltip label={album.wikipedia_url ? 'Wikipedia' : 'No Wikipedia page found'}>
        <ActionIcon
          component="a"
          {...circle}
          variant="light"
          color="gray"
          href={album.wikipedia_url ?? undefined}
          {...(album.wikipedia_url ? EXTERNAL : {})}
          data-disabled={!album.wikipedia_url || undefined}
          aria-label="Wikipedia"
        >
          <IconBrandWikipedia size={iconSize} />
        </ActionIcon>
      </Tooltip>
      {children}
    </Group>
  )
}

/**
 * The Spotify circle. With a pinned preference it is a plain link to the app
 * or the web player; otherwise it opens a small chooser.
 */
function SpotifyLink({ albumId }: { albumId: string | null }) {
  const [opened, setOpened] = useState(false)
  const { isMobile, circle, iconSize } = useCircleSize()
  // Read on render rather than cached: the profile page may change it, and
  // localStorage is cheap.
  const mode = getSpotifyOpenMode()

  if (!albumId) {
    return (
      <Tooltip label="Not found on Spotify">
        <ActionIcon {...circle} variant="light" color="green" data-disabled aria-label="Spotify">
          <IconBrandSpotify size={iconSize} />
        </ActionIcon>
      </Tooltip>
    )
  }

  if (mode !== 'ask') {
    const href = mode === 'app' ? spotifyAppUrl(albumId) : spotifyWebUrl(albumId)
    return (
      <Tooltip label="Spotify">
        <ActionIcon
          component="a"
          {...circle}
          variant="light"
          color="green"
          href={href}
          {...(mode === 'web' ? EXTERNAL : {})}
          aria-label="Spotify"
        >
          <IconBrandSpotify size={iconSize} />
        </ActionIcon>
      </Tooltip>
    )
  }

  return (
    <Popover opened={opened} onChange={setOpened} position="bottom" withArrow shadow="md">
      <Popover.Target>
        <Tooltip label="Spotify" disabled={opened}>
          <ActionIcon
            {...circle}
            variant="light"
            color="green"
            onClick={() => setOpened((o) => !o)}
            aria-label="Spotify"
            aria-expanded={opened}
          >
            <IconBrandSpotify size={iconSize} />
          </ActionIcon>
        </Tooltip>
      </Popover.Target>
      <Popover.Dropdown p="xs">
        <Stack gap={6}>
          <Group gap="xs" wrap="nowrap">
            <Button
              component="a"
              href={spotifyAppUrl(albumId)}
              size={isMobile ? 'md' : 'xs'}
              variant="light"
              color="green"
              leftSection={<IconDeviceDesktop size={isMobile ? 18 : 14} />}
              onClick={() => setOpened(false)}
            >
              App
            </Button>
            <Button
              component="a"
              href={spotifyWebUrl(albumId)}
              {...EXTERNAL}
              size={isMobile ? 'md' : 'xs'}
              variant="light"
              color="green"
              leftSection={<IconWorld size={isMobile ? 18 : 14} />}
              onClick={() => setOpened(false)}
            >
              Web
            </Button>
          </Group>
          <Text size="xs" c="dimmed" ta="center">
            <Anchor component={Link} to="/profile" size="xs">Set a default</Anchor>
          </Text>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  )
}
