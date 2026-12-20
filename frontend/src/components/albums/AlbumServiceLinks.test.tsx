import { describe, it, expect, beforeEach } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderWithProviders } from '../../test/renderWithProviders'
import AlbumServiceLinks, { isBandcampUrl } from './AlbumServiceLinks'
import { setSpotifyOpenMode } from '../../utils/spotifyLinks'

const ALL_LINKS = {
  spotify_album_id: 'sp123',
  apple_music_album_id: 'am456',
  youtube_music_id: 'MPREb_yt',
  artist_url: 'https://artist.example/album',
  wikipedia_url: 'https://en.wikipedia.org/wiki/OK_Computer',
}

const NO_LINKS = {
  spotify_album_id: null,
  apple_music_album_id: null,
  youtube_music_id: null,
  artist_url: null,
  wikipedia_url: null,
}

describe('AlbumServiceLinks', () => {
  beforeEach(() => localStorage.clear())

  it('links each service by icon', () => {
    renderWithProviders(<AlbumServiceLinks album={ALL_LINKS} />)
    expect(screen.getByRole('link', { name: 'Apple Music' })).toHaveAttribute('href', 'https://music.apple.com/album/am456')
    expect(screen.getByRole('link', { name: 'YouTube Music' })).toHaveAttribute('href', 'https://music.youtube.com/browse/MPREb_yt')
    expect(screen.getByRole('link', { name: 'Open URL' })).toHaveAttribute('href', 'https://artist.example/album')
    expect(screen.getByRole('link', { name: 'Wikipedia' })).toHaveAttribute('href', 'https://en.wikipedia.org/wiki/OK_Computer')
  })

  it('keeps disabled slots for missing core links and hides optional ones', () => {
    renderWithProviders(<AlbumServiceLinks album={NO_LINKS} />)
    expect(screen.getByLabelText('Spotify')).toHaveAttribute('data-disabled')
    expect(screen.getByLabelText('Apple Music')).toHaveAttribute('data-disabled')
    expect(screen.getByLabelText('Wikipedia')).toHaveAttribute('data-disabled')
    expect(screen.queryByLabelText('YouTube Music')).not.toBeInTheDocument()
    expect(screen.queryByLabelText('Open URL')).not.toBeInTheDocument()
  })

  it('asks app or web for Spotify by default', async () => {
    renderWithProviders(<AlbumServiceLinks album={ALL_LINKS} />)
    await userEvent.click(screen.getByRole('button', { name: 'Spotify' }))
    expect(await screen.findByRole('link', { name: 'App' })).toHaveAttribute('href', 'spotify:album:sp123')
    expect(screen.getByRole('link', { name: 'Web' })).toHaveAttribute('href', 'https://open.spotify.com/album/sp123')
  })

  it('links straight to the app when that is the saved preference', () => {
    setSpotifyOpenMode('app')
    renderWithProviders(<AlbumServiceLinks album={ALL_LINKS} />)
    expect(screen.getByRole('link', { name: 'Spotify' })).toHaveAttribute('href', 'spotify:album:sp123')
  })

  it('links straight to the web player when that is the saved preference', () => {
    setSpotifyOpenMode('web')
    renderWithProviders(<AlbumServiceLinks album={ALL_LINKS} />)
    const link = screen.getByRole('link', { name: 'Spotify' })
    expect(link).toHaveAttribute('href', 'https://open.spotify.com/album/sp123')
    expect(link).toHaveAttribute('target', '_blank')
  })

  it('shows a Bandcamp artist URL as Bandcamp', () => {
    renderWithProviders(
      <AlbumServiceLinks album={{ ...ALL_LINKS, artist_url: 'https://radiohead.bandcamp.com/album/ok' }} />,
    )
    expect(screen.getByRole('link', { name: 'Bandcamp' })).toHaveAttribute('href', 'https://radiohead.bandcamp.com/album/ok')
    expect(screen.queryByRole('link', { name: 'Open URL' })).not.toBeInTheDocument()
  })
})

describe('isBandcampUrl', () => {
  it.each([
    ['https://artist.bandcamp.com/album/x', true],
    ['https://bandcamp.com/discover', true],
    ['https://artist.bandcamp.co/album/x', true],
    ['https://notbandcamp.com/x', false],
    ['https://bandcamp.com.evil.example/x', false],
    ['not a url', false],
  ])('%s → %s', (url, expected) => {
    expect(isBandcampUrl(url)).toBe(expected)
  })
})
