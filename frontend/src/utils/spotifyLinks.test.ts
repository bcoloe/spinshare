import { describe, it, expect, beforeEach } from 'vitest'
import { getSpotifyOpenMode, setSpotifyOpenMode } from './spotifyLinks'

describe('spotify open mode preference', () => {
  beforeEach(() => localStorage.clear())

  it('defaults to asking', () => {
    expect(getSpotifyOpenMode()).toBe('ask')
  })

  it('round-trips app and web', () => {
    setSpotifyOpenMode('app')
    expect(getSpotifyOpenMode()).toBe('app')
    setSpotifyOpenMode('web')
    expect(getSpotifyOpenMode()).toBe('web')
  })

  it('clears the stored value when set back to ask', () => {
    setSpotifyOpenMode('web')
    setSpotifyOpenMode('ask')
    expect(localStorage.getItem('spinshare_spotify_open_mode')).toBeNull()
    expect(getSpotifyOpenMode()).toBe('ask')
  })

  it('ignores unknown stored values', () => {
    localStorage.setItem('spinshare_spotify_open_mode', 'bogus')
    expect(getSpotifyOpenMode()).toBe('ask')
  })
})
