import type { AlbumSearchResult } from '../services/albumSearchService'

export interface LibraryViewOptions {
  query: string
  hideNominated: boolean
  isNominated: (album: AlbumSearchResult) => boolean
}

/** Loaded library albums to display, in the service's order (most recently saved first). */
export function filterLibrary(albums: AlbumSearchResult[], options: LibraryViewOptions): AlbumSearchResult[] {
  const q = options.query.trim().toLowerCase()
  return albums.filter(
    (a) =>
      (!q || a.title.toLowerCase().includes(q) || a.artist.toLowerCase().includes(q)) &&
      !(options.hideNominated && options.isNominated(a)),
  )
}
