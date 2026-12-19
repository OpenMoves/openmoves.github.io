import { Button } from '@mantine/core'
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { positionKey, type LineMove } from '../repertoire'
import { moveText } from './format'
import { releaseFocus, usePageKeys } from './NextButton'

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

/** Under every board: the moves that led there (`children`), and ‹ › to step through them (`nav`). */
export function LineRow({ nav, children }: { nav: ReactNode; children: ReactNode }) {
  const path = useRef<HTMLDivElement>(null)
  const shown = useRef<string | null>(null)
  // A line too long for the row shows its latest moves.
  useLayoutEffect(() => {
    const row = path.current!
    if (row.textContent === shown.current) return
    shown.current = row.textContent
    row.scrollTop = row.scrollHeight
  })
  return (
    <div className="line-row">
      <div className="line-path" ref={path} role="group" aria-label="Moves leading to this position">{children}</div>
      {nav}
    </div>
  )
}

/**
 * The moves of a line. Pointing at one shows its position until the cursor leaves them (`onPeek`),
 * and a click goes there. `current`: how many of them are on the board, all unless it says otherwise.
 * `isChoice`: the ones that stand out.
 */
export function MovePath({ steps, current = steps.length, isChoice, onGo, onPeek }: {
  steps: readonly Pick<LineMove, 'san' | 'color' | 'moveNo'>[]
  current?: number
  isChoice?(ply: number): boolean
  onGo?(ply: number): void
  onPeek?(ply: number | null): void
}) {
  if (!steps.length) return 'Starting position'
  return (
    <span onPointerLeave={() => onPeek?.(null)}>
      {steps.map((step, i) => (
        <Fragment key={i}>
          {i > 0 && ' '}
          <button type="button" className={isChoice?.(i + 1) ? 'move choice' : 'move'} disabled={!onGo}
            aria-current={i + 1 === current ? 'step' : undefined}
            onPointerEnter={(e) => e.pointerType === 'mouse' && onPeek?.(i + 1)}
            onClick={(e) => {
              onGo?.(i + 1)
              releaseFocus(e.currentTarget)
            }}>
            {moveText(step, i === 0)}
          </button>
        </Fragment>
      ))}
    </span>
  )
}

/** The move of a line that is pointed at, until the line changes: how many moves lead to it, or null. */
export function usePeek(moves: readonly { san: string }[]) {
  const line = moves.map((move) => move.san).join(' ')
  const [at, setAt] = useState<{ line: string; ply: number } | null>(null)
  return [at?.line === line ? at.ply : null, (ply: number | null) => setAt(ply === null ? null : { line, ply })] as const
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
  const [peeked, peek] = usePeek(moves)
  const played = positionKey(moves.at(-1)?.fen ?? start) !== positionKey(fen)
  const end = moves.length + (played ? 1 : 0)
  const go = (to: number) => {
    peek(null)
    setPly(to < end ? to : null)
  }
  const at = peeked ?? ply ?? end
  return {
    /** What the board shows instead of the page's own position, or null. */
    view: at < end ? earlier(line, at) : null,
    /** Whether you went back, not just pointed at a move. */
    back: ply !== null,
    path: <MovePath steps={moves} current={at} onGo={go} onPeek={peek} />,
    nav: <LineNav {...lineSteps(ply ?? end, end, go)} />,
  }
}
