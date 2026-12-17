// Small preferences, kept in localStorage (files and progress live in IndexedDB, see storage/).

import type { Order } from './repertoire'
import { writePreference } from './storage/generation'

import { ORDER_KEY as PREFS_KEY } from './storage/registry'

export interface Prefs {
  order: Order
}

export function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>
    return { order: p.order === 'line' ? 'line' : 'depth' }
  } catch {
    return { order: 'depth' }
  }
}

export function savePrefs(prefs: Prefs): void {
  const value = JSON.stringify(prefs)
  void writePreference(() => localStorage.setItem(PREFS_KEY, value))
}
