import { Button } from '@mantine/core'
import { useState } from 'react'
import { positionKey, type LineMove } from '../repertoire'
import { moveText } from './format'
import { usePageKeys } from './NextButton'

interface Props {
  suspended?: boolean
  /** Each is missing when there is nowhere to go that way. */
  onStart?(): void
  onBack?(): void
  onForward?(): void
  onEnd?(): void
}

/** ‹ and › go through the line on the board, as ← and → do. ↑ and Home go to its start, ↓ and End to its end. */
export function LineNav({ suspended, onStart, onBack, onForward, onEnd }: Props) {
  usePageKeys((key, event) => {
    const steps: Record<string, (() => void) | undefined> = {
      ArrowLeft: onBack, ArrowRight: onForward, ArrowUp: onStart, Home: onStart, ArrowDown: onEnd, End: onEnd,
    }
    if (suspended || !Object.hasOwn(steps, key)) return
    event.preventDefault()
    steps[key]?.()
  })
  const button = (text: string, label: string, key: string, go?: () => void) => (
    <Button size="xs" aria-label={label} title={`${label} (${key})`} data-disabled={!go || undefined} aria-disabled={!go} onClick={go}>
      {text}
    </Button>
  )
  return (
    <div className="line-nav">
      {button('‹', 'Previous move', '←', onBack)}
      {button('›', 'Next move', '→', onForward)}
    </div>
  )
}

/** Goes through places 0 to `end` of a line, from place `at`. */
export function lineSteps(at: number, end: number, go: (to: number) => void): Props {
  const back = at > 0
  const forward = at < end
  return {
    onStart: back ? () => go(0) : undefined,
    onBack: back ? () => go(at - 1) : undefined,
    onForward: forward ? () => go(at + 1) : undefined,
    onEnd: forward ? () => go(end) : undefined,
  }
}

/** The moves that led to a position, from the line's first position. */
export interface LineTo {
  start: string
  moves: readonly LineMove[]
}

/** An earlier position of a line, as the board shows it. */
export function earlier({ start, moves }: LineTo, ply: number) {
  const last = moves[ply - 1] as LineMove | undefined
  return { label: last ? moveText(last) : 'Starting position', board: { fen: last?.fen ?? start, last, mark: undefined, enabled: false } }
}

/**
 * Looking back at the moves before the position a page shows: the one `line` leads to, or the one
 * after a move you played there. When the page shows another position (`fen`), so does the board.
 */
export function useLookBack(line: LineTo, fen: string) {
  const [ply, setPly] = useState<number | null>(null)
  const [shown, setShown] = useState(fen)
  if (shown !== fen) {
    setShown(fen)
    setPly(null)
  }
  const { moves, start } = line
  const played = positionKey(moves.at(-1)?.fen ?? start) !== positionKey(fen)
  const end = moves.length + (played ? 1 : 0)
  const go = (to: number) => setPly(to < end ? to : null)
  return {
    ply,
    /** What the board shows instead of the page's own position, or null. */
    view: ply === null ? null : earlier(line, ply),
    go,
    nav: <LineNav {...lineSteps(ply ?? end, end, go)} />,
  }
}
