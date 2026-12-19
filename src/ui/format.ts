import { isMoveQualityNag, nagGlyph } from '../pgn/nags'
import type { Color } from '../pgn/types'
import type { RNode } from '../repertoire'
import { SAMPLES } from '../sample'
import type { Tool } from '../storage/keys'

export const sideName = (c: Color): string => (c === 'w' ? 'White' : 'Black')
export const toolName = (tool: Tool): string => (tool === 'practice' ? 'Study' : 'Reduce')

/** Keep the file name for downloads, but show the opening name in the app. */
export function repertoireName(fileName: string): string {
  const stem = fileName.replace(/\.(pgn|txt)$/i, '') || fileName
  if (stem === fileName) return fileName
  const base = stem.replace(/(?: \(\d+\)|-reduced)+$/, '')
  const sample = SAMPLES.find((s) => s.fileName === `${base}.pgn`)
  const name = sample?.label ?? (base === 'pasted-repertoire' ? 'Pasted PGN' : base)
  return name + stem.slice(base.length).replace('-reduced', ' (reduced)')
}

type NotationMove = Pick<RNode, 'moveNo' | 'san' | 'color'>

/** "6.Be3", "6…e5", or just "e5" when the number is not needed. */
export function moveText(n: NotationMove, withNumber = true): string {
  if (!n.san) return 'Start'
  if (n.color === 'w') return `${n.moveNo}.${n.san}`
  return withNumber ? `${n.moveNo}…${n.san}` : n.san
}

/** "1.e4 c5 2.Nf3" — numbers on White's moves and on the first move. */
export function lineText(moves: NotationMove[]): string {
  return moves.map((m, i) => moveText(m, i === 0)).join(' ')
}

/** Shortens long lines to "1.e4 c5 … 5.Nc3 a6 6.Be3". */
export function shortLineText(moves: NotationMove[], max = 7): string {
  if (moves.length <= max) return lineText(moves)
  return `${lineText(moves.slice(0, 2))} … ${lineText(moves.slice(-(max - 3)))}`
}

/** Move-quality glyphs that follow the SAN ("!?"), and the rest ("±"). */
export function splitNags(nags: number[]): { quality: string; other: string } {
  return {
    quality: nags.filter(isMoveQualityNag).map(nagGlyph).join(''),
    other: nags.filter((n) => !isMoveQualityNag(n)).map(nagGlyph).join(' '),
  }
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString()} ${n === 1 ? one : many}`
}

/** "2026-12-17 18:46 local time": the style of the UTC game dates, in this device's time zone. */
export function localStamp(ms: number): string {
  const d = new Date(ms)
  const two = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())} local time`
}

/** "3 hours ago", or "in 3 hours" for a time still to come. */
export function timeAgo(ms: number): string {
  const s = Math.round((ms - Date.now()) / 1000)
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' })
  const abs = Math.abs(s)
  if (abs < 60) return rtf.format(s, 'second')
  if (abs < 3600) return rtf.format(Math.round(s / 60), 'minute')
  if (abs < 86400) return rtf.format(Math.round(s / 3600), 'hour')
  return rtf.format(Math.round(s / 86400), 'day')
}

/** The day of a date: "today", "tomorrow", "in 3 days". */
export function onDay(ms: number): string {
  const days = Math.round((new Date(ms).setHours(0, 0, 0, 0) - new Date().setHours(0, 0, 0, 0)) / 86_400_000)
  return new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' }).format(days, 'day')
}

/** Size of a text (as UTF-8 for plain ASCII PGN). */
export function formatSize(chars: number): string {
  if (chars < 1024) return `${chars} B`
  if (chars < 1024 * 1024) return `${(chars / 1024).toFixed(1)} KB`
  return `${(chars / 1024 / 1024).toFixed(1)} MB`
}
