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
  games?: true
  /** Practice: a random quiz on this Study repertoire (#/practice/white/<id>/quiz). */
  quiz?: true
  search?: true
  drill?: true
}

export function parseRoute(hash: string): Route {
  const parts = hash.split('?')[0].replace(/^#\/?/, '').replace(/\/$/, '').split('/')
  if (parts[0] === 'data') return { page: 'data', color: null }
  if (parts[0] === 'games') {
    const drill = parts.at(-1) === 'practice'
    if (drill) parts.pop()
    const search = parts.at(-1) === 'search'
    if (search) parts.pop()
    const [, side, id, extra] = parts
    const color = side === 'white' ? 'w' : side === 'black' ? 'b' : null
    if ((side && !color) || extra != null || (id != null && !validId(id))) return { page: 'games', color: null }
    return { page: 'games', color, ...(id ? { id } : {}), ...(search ? { search: true as const } : {}), ...(drill ? { drill: true as const } : {}) }
  }
  const editPractice = parts[0] === 'reduce' && parts.length >= 3 && parts.at(-1) === 'practice'
  if (editPractice) parts.pop()
  const drill = parts[0] === 'practice' && parts.at(-2) === 'games' && parts.at(-1) === 'practice'
  if (drill) parts.pop()
  const games = parts[0] === 'practice' && parts.length >= 3 && parts.at(-1) === 'games'
  if (games) parts.pop()
  const quiz = !games && !drill && parts[0] === 'practice' && parts.length >= 3 && parts.at(-1) === 'quiz'
  if (quiz) parts.pop()
  const [page, side, id, extra] = parts
  const color = side === 'white' ? 'w' : side === 'black' ? 'b' : null
  const badPath = extra != null || (id != null && !validId(id))
  return {
    page: page === 'reduce' ? 'reduce' : 'practice',
    color: badPath ? null : color,
    ...(color && id && !badPath ? { id } : {}),
    ...(color && editPractice && !badPath ? { editPractice: true as const } : {}),
    ...(color && games && !badPath ? { games: true as const } : {}),
    ...(color && games && drill && !badPath ? { drill: true as const } : {}),
    ...(color && quiz && !badPath ? { quiz: true as const } : {}),
  }
}

export function routeHref(r: Route): string {
  const slot = `#/${r.page}` + (r.color ? `/${sideSlug(r.color)}${r.id ? `/${r.id}` : ''}` : '')
  if (r.page === 'games') return slot + (r.search ? '/search' : '') + (r.drill ? '/practice' : '')
  if (!r.color) return slot
  if (r.page === 'reduce') return r.editPractice ? slot + '/practice' : slot
  if (!r.games) return r.quiz ? slot + '/quiz' : slot
  return slot + (r.drill ? '/games/practice' : '/games')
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
