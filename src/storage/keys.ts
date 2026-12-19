import type { Color } from '../pgn/types'

export type Tool = 'reduce' | 'practice'
export const PRACTICE_DEFAULTS_KEY = 'practice/defaults'
/** What is kept of a repertoire, each part under its own key (see slots.ts). */
export const PARTS = {
  reduce: ['meta', 'text', 'state'],
  practice: ['meta', 'text', 'original', 'state', 'draft', 'settings', 'progress', 'summary'],
} as const
export type Part = (typeof PARTS)['practice'][number]

/** Files saved before the library was introduced have no id. Keep their keys and URLs intact. */
export interface Slot {
  color: Color
  id?: string
}

export const sideSlug = (c: Color): 'white' | 'black' => (c === 'w' ? 'white' : 'black')
export const validId = (id: string) => /^[a-f0-9]{16}$/.test(id)

/** 16 random hex digits: repertoire ids and data generations. */
export function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function newSlot(color: Color): Slot {
  return { color, id: randomId() }
}

export function slotKey(tool: Tool, slot: Slot | Color, part: Part): string {
  const { color, id } = typeof slot === 'string' ? { color: slot } : slot
  return [tool, sideSlug(color), id, part].filter(Boolean).join('/')
}

const SLOT_KEY = new RegExp(`^(reduce|practice)/(white|black)/(?:([a-f0-9]{16})/)?(${PARTS.practice.join('|')})$`)

export function parseSlotKey(key: string): { tool: Tool; slot: Slot; part: Part } | null {
  const match = SLOT_KEY.exec(key)
  if (!match) return null
  const [, tool, side, id, part] = match
  return { tool: tool as Tool, slot: { color: side === 'white' ? 'w' : 'b', id }, part: part as Part }
}
