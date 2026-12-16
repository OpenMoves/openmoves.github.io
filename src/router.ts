// Pages live in the URL hash (#/practice/white), so the site works on any static host,
// at a domain root or under a sub-path, without server rewrites.

import { useMemo, useSyncExternalStore } from 'react'
import type { Color } from './pgn/types'

export type Page = 'reduce' | 'practice'

export interface Route {
  page: Page
  /** The White or Black slot that is open, or null for the page's start screen. */
  color: Color | null
}

export function parseRoute(hash: string): Route {
  const [page, side] = hash.replace(/^#\/?/, '').split(/[/?]/)
  return {
    page: page === 'reduce' ? 'reduce' : 'practice',
    color: side === 'white' ? 'w' : side === 'black' ? 'b' : null,
  }
}

export function routeHref(r: Route): string {
  return `#/${r.page}${r.color ? `/${r.color === 'w' ? 'white' : 'black'}` : ''}`
}

const listeners = new Set<() => void>()

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  window.addEventListener('hashchange', cb)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('hashchange', cb)
  }
}

export function navigate(r: Route, { replace = false } = {}): void {
  const href = routeHref(r)
  if (location.hash === href) return
  if (replace) {
    history.replaceState(history.state, '', href)
    for (const cb of listeners) cb()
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
