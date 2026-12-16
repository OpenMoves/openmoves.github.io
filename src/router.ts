// Pages live in the URL hash (#/practice/white), so the site works on any static host,
// at a domain root or under a sub-path, without server rewrites.

import { useMemo, useSyncExternalStore } from 'react'
import type { Color } from './pgn/types'
import { sideSlug, validId } from './storage/keys'

export type Page = 'reduce' | 'practice'

export interface Route {
  page: Page
  color: Color | null
  /** Absent on the library and on the original one-file-per-side URLs. */
  id?: string
}

export function parseRoute(hash: string): Route {
  const [page, side, id, extra] = hash.split('?')[0].replace(/^#\/?/, '').replace(/\/$/, '').split('/')
  const color = side === 'white' ? 'w' : side === 'black' ? 'b' : null
  const badPath = extra != null || (id && !validId(id))
  return {
    page: page === 'reduce' ? 'reduce' : 'practice',
    color: badPath ? null : color,
    ...(color && id && !badPath ? { id } : {}),
  }
}

export function routeHref(r: Route): string {
  if (!r.color) return `#/${r.page}`
  return `#/${r.page}/${sideSlug(r.color)}${r.id ? `/${r.id}` : ''}`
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
