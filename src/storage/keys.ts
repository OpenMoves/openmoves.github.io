import type { Color } from '../pgn/types'

export type Tool = 'reduce' | 'practice'
export const PRACTICE_DEFAULTS_KEY = 'practice/defaults'
export type Part = 'meta' | 'text' | 'original' | 'state' | 'draft' | 'settings' | 'progress' | 'summary'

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

export function parseSlotKey(key: string): { tool: Tool; slot: Slot; part: Part } | null {
  const match = /^(reduce|practice)\/(white|black)\/(?:([^/]+)\/)?(meta|text|original|state|draft|settings|progress|summary)$/.exec(
    key,
  )
  if (!match) return null
  const [, tool, side, id, part] = match
  if (id && !validId(id)) return null
  return { tool: tool as Tool, slot: { color: side === 'white' ? 'w' : 'b', id }, part: part as Part }
}
