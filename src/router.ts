// Pages live in the URL hash (#/practice/white), so the site works on any static host,
// at a domain root or under a sub-path, without server rewrites.

import { useMemo, useSyncExternalStore } from 'react'
import type { Color } from './pgn/types'
import { sideSlug, validId } from './storage/keys'

export type Page = 'reduce' | 'practice' | 'games' | 'data'

export interface Route {
  page: Page
  color: Color | null
  /** Absent on the library and on the original one-file-per-side URLs. */
  id?: string
  /** Reduce the named Practice slot, including the original no-id slot. */
  editPractice?: true
  /** Study's Practice mode: a random quiz on this repertoire (#/practice/white/<id>/quiz). */
  quiz?: true
  /** Review: drilling the current position (#/games/white/<id>/practice). */
  drill?: true
}

/** The last part of an address that opens a page's other mode, and the route's name for that mode. */
const MODES = {
  reduce: ['practice', 'editPractice'],
  practice: ['quiz', 'quiz'],
  games: ['practice', 'drill'],
} as const

export function parseRoute(hash: string): Route {
  const parts = hash.split('?')[0].replace(/^#\/?/, '').replace(/\/$/, '').split('/')
  if (parts[0] === 'data') return { page: 'data', color: null }
  // Study's own Review mistakes page (#/practice/white/<id>/games) moved to Review.
  if (parts[0] === 'practice' && parts.at(-2) === 'games' && parts.at(-1) === 'practice') parts.pop()
  const moved = parts[0] === 'practice' && parts.length >= 3 && parts.at(-1) === 'games'
  if (moved) {
    parts[0] = 'games'
    parts.pop()
  }
  const page = parts[0] === 'reduce' || parts[0] === 'games' ? parts[0] : 'practice'
  const [word, mode] = MODES[page]
  // Only Review has its other mode without a side too.
  const on = !moved && parts[0] === page && parts.at(-1) === word && (page === 'games' || parts.length >= 3)
  if (on) parts.pop()
  const [, side, id, extra] = parts
  const color = side === 'white' ? 'w' : side === 'black' ? 'b' : null
  const badPath = extra != null || (id != null && !validId(id)) || (!color && (page !== 'games' || !!side))
  if (badPath) return { page, color: null }
  return { page, color, ...(id && { id }), ...(on && { [mode]: true }) }
}

export function routeHref(r: Route): string {
  const slot = `#/${r.page}` + (r.color ? `/${sideSlug(r.color)}${r.id ? `/${r.id}` : ''}` : '')
  if (r.page === 'data' || (!r.color && r.page !== 'games')) return slot
  const [word, mode] = MODES[r.page]
  return r[mode] ? `${slot}/${word}` : slot
}

function subscribe(cb: () => void): () => void {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

export function navigate(r: Route, { replace = false } = {}): void {
  const href = routeHref(r)
  if (location.hash === href) return
  if (replace) {
    history.replaceState(history.state, '', href)
    // The browser only says so itself for a new history entry.
    window.dispatchEvent(new Event('hashchange'))
  } else {
    location.hash = href
  }
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(
    subscribe,
    () => location.hash,
    () => '',
  )
  return useMemo(() => parseRoute(hash), [hash])
}
