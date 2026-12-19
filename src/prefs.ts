// Small preferences, kept in localStorage (files and progress live in IndexedDB, see storage/).

import type { Order } from './repertoire'
import { readLocal, writeLocal } from './storage/generation'

import { ORDER_KEY as PREFS_KEY } from './storage/registry'

export interface Prefs {
  order: Order
  /** Reduce shows the comments on its moves in full. */
  fullComments: boolean
  /** Learn's list of moves is closed. */
  hideMoves: boolean
}

export function loadPrefs(): Prefs {
  try {
    const p = JSON.parse(readLocal(PREFS_KEY) ?? '{}') as Partial<Prefs>
    return {
      order: p.order === 'line' ? 'line' : 'depth',
      fullComments: p.fullComments === true,
      hideMoves: p.hideMoves === true,
    }
  } catch {
    return { order: 'depth', fullComments: false, hideMoves: false }
  }
}

export function savePrefs(prefs: Partial<Prefs>): void {
  void writeLocal(PREFS_KEY, JSON.stringify({ ...loadPrefs(), ...prefs }))
}
