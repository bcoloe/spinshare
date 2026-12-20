// How a Spotify album link opens: in the desktop/mobile app (spotify: URI) or
// in the browser (open.spotify.com). The two serve different users — a
// spotify: URI does nothing without the app installed, while the web URL never
// jumps straight into the desktop app — so by default the user is asked each
// time and may pin a choice in their profile.
//
// The preference is per device (localStorage), not per account: whether the
// app is installed is a property of the machine, not of who is signed in.

export type SpotifyOpenMode = 'ask' | 'app' | 'web'

const PREF_KEY = 'spinshare_spotify_open_mode'

export function getSpotifyOpenMode(): SpotifyOpenMode {
  try {
    const raw = localStorage.getItem(PREF_KEY)
    if (raw === 'app' || raw === 'web') return raw
  } catch {}
  return 'ask'
}

export function setSpotifyOpenMode(mode: SpotifyOpenMode): void {
  try {
    if (mode === 'ask') localStorage.removeItem(PREF_KEY)
    else localStorage.setItem(PREF_KEY, mode)
  } catch {}
}

export function spotifyAppUrl(albumId: string): string {
  return `spotify:album:${albumId}`
}

export function spotifyWebUrl(albumId: string): string {
  return `https://open.spotify.com/album/${albumId}`
}
