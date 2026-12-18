import { Chessground } from '@lichess-org/chessground'
import type { Api } from '@lichess-org/chessground/api'
import type { DrawShape } from '@lichess-org/chessground/draw'
import type { Dests, Key, SquareClasses } from '@lichess-org/chessground/types'
import '@lichess-org/chessground/assets/chessground.base.css'
import { Chess, type Move } from 'chess.js'
import { useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Color } from '../pgn/types'
import type { PracticeSettings } from '../storage/slots'
import { BOARD_SPRITE } from './pieceFit'
import './training-board.css'

const roles: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }
const team = (c: Color): 'white' | 'black' => (c === 'w' ? 'white' : 'black')

// Use the project's existing, trusted Cburnett sprite for Chessground's CSS pieces, drawn across
// the whole square like the static board's, at Lichess's scale.
const pieceStyles = Array.from(
  BOARD_SPRITE.matchAll(/<symbol id="op-([wb])([kqrbnp])"[^>]*>(.*?)<\/symbol>/g),
  ([, color, role, body]) => {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 40 40">${body}</svg>`
    return `.training-board piece.${team(color as Color)}.${roles[role]}{background-image:url("data:image/svg+xml,${encodeURIComponent(svg)}")}`
  },
).join('\n')

/** Keep chess.js in charge of legality, notation, en passant and promotion choices. `only`: UCI moves. */
export function boardMoves(fen: string, only?: readonly string[]) {
  const chess = new Chess(fen)
  const dests: Dests = new Map()
  const moves = new Map<string, Move[]>()
  const add = (move: Move, to: Key) => {
    const key = move.from + to
    const previous = moves.get(key)
    if (previous) previous.push(move)
    else {
      moves.set(key, [move])
      const squares = dests.get(move.from) ?? []
      squares.push(to)
      dests.set(move.from, squares)
    }
  }
  for (const move of chess.moves({ verbose: true })) {
    if (only && !only.includes(move.lan)) continue
    add(move, move.to)
    if (move.isKingsideCastle() || move.isQueensideCastle())
      add(move, ((move.isKingsideCastle() ? 'h' : 'a') + move.from[1]) as Key)
  }
  return { dests, moves, check: chess.inCheck(), turnColor: team(chess.turn()) }
}

export interface MoveArrow {
  from: string
  to: string
  color: string
  opacity: number
  /** In 64ths of a square, like Lichess's. */
  width: number
}

interface Props {
  fen: string
  color: Color
  last?: { from: string; to: string }
  mark?: { sq: string; tone: 'wrong' | 'other' | 'right' | 'hint' }
  arrow?: { from: string; to: string }
  arrows?: readonly MoveArrow[]
  /** Only these moves (UCI) can be played, and each piece goes back: the position stays. */
  choices?: readonly string[]
  label?: string
  speed?: number
  /** Each preference is on unless set to false. */
  settings?: Partial<Pick<PracticeSettings, 'coordinates' | 'showLegalMoves' | 'highlightLastMove'>>
  /** Analysis can follow both sides without flipping the board. */
  playBoth?: boolean
  enabled: boolean
  onPlay(move: Move): void
}

export function TrainingBoard({
  fen,
  color,
  last,
  mark,
  arrow,
  arrows = [],
  choices,
  label = 'Chess board',
  speed = 1,
  settings,
  enabled,
  playBoth = false,
  onPlay,
}: Props) {
  const { coordinates = true, showLegalMoves = true, highlightLastMove = true } = settings ?? {}
  const boardFocus = useRef<HTMLDivElement>(null)
  const el = useRef<HTMLDivElement>(null)
  const api = useRef<Api | null>(null)
  const [promotions, setPromotions] = useState<Move[] | null>(null)
  const legal = useMemo(() => boardMoves(fen, choices), [fen, choices])
  const movable = playBoth ? legal.turnColor : team(color)
  const play = useEffectEvent((from: Key, to: Key) => {
    const options = legal.moves.get(from + to)
    if (!enabled || !options) return
    // Chessground prevents native focus on drop. Don't leave Space or
    // Enter aimed at a previously clicked ranking row or settings button.
    boardFocus.current?.focus({ preventScroll: true })
    if (options.length > 1) setPromotions(options)
    else finish(options[0])
  })
  const finish = (move: Move) => {
    onPlay(move)
    if (choices) api.current?.set(position(true))
  }

  // A new exercise mounts a fresh board so unrelated positions never morph into each other.
  useLayoutEffect(() => {
    const board = Chessground(el.current!, {
      fen,
      orientation: team(color),
      ranksPosition: 'left',
      disableContextMenu: true,
      // Animation: set by the next effect, before anything moves.
      premovable: { enabled: false },
      movable: {
        free: false,
        rookCastle: true,
        events: {
          after: (from, to) => {
            if (api.current === board) play(from, to)
          },
        },
      },
    })
    api.current = board
    return () => {
      api.current = null
      // A queued Chessground frame can outlive this element. Don't draw a
      // hint against zero-sized bounds after switching positions.
      if (board.state.drawable.autoShapes.length) board.setAutoShapes([])
      board.destroy()
    }
  }, [])

  useLayoutEffect(() => {
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    api.current!.set({ animation: { enabled: !still, duration: Math.round(220 / speed) } })
  }, [speed])

  useLayoutEffect(() => {
    api.current!.set({
      movable: { showDests: showLegalMoves },
      highlight: { lastMove: highlightLastMove },
    })
  }, [showLegalMoves, highlightLastMove])

  const position = (playable: boolean) => ({
    fen,
    turnColor: legal.turnColor,
    check: legal.check,
    lastMove: last ? [last.from as Key, last.to as Key] : undefined,
    movable: { color: playable ? movable : undefined, dests: playable ? legal.dests : new Map() },
  })

  useLayoutEffect(() => {
    const board = api.current!
    board.cancelMove()
    board.set(position(enabled))
    if (!enabled) setPromotions(null)
  }, [fen, legal, movable, enabled, last?.from, last?.to])

  useLayoutEffect(() => {
    const custom: SquareClasses = new Map()
    if (mark) custom.set(mark.sq as Key, 'feedback-' + mark.tone)
    api.current!.set({ highlight: { custom } })
  }, [mark?.sq, mark?.tone])

  useLayoutEffect(() => {
    const board = api.current!
    const shapes: DrawShape[] = arrow ? [{ orig: arrow.from as Key, dest: arrow.to as Key, brush: 'green' }] : []
    for (const { from, to, color, ...line } of arrows) {
      const percent = Math.round(line.opacity * 20) * 5
      const lineWidth = Math.round(line.width)
      const key = [color.slice(1), percent, lineWidth].join('-')
      board.state.drawable.brushes[key] = { key, color, opacity: percent / 100, lineWidth }
      shapes.push({ orig: from as Key, dest: to as Key, brush: key })
    }
    board.setAutoShapes(shapes)
  }, [arrow?.from, arrow?.to, JSON.stringify(arrows)])

  const cancel = () => {
    setPromotions(null)
    api.current?.set(position(true))
  }

  return (
    <div ref={boardFocus} tabIndex={-1} className="training-board" data-coordinates={coordinates} role="group" aria-label={label}>
      <style>{pieceStyles}</style>
      <div ref={el} className="cg-wrap" />
      {promotions && (
        <div
          className="promote"
          role="group"
          aria-label="Promote to"
          onClick={cancel}
          onKeyDown={(event) => {
            if (event.key === 'Escape') cancel()
          }}
        >
          {['q', 'n', 'r', 'b'].filter((p) => promotions.some((move) => move.promotion === p)).map((p, i) => (
            <button
              key={p}
              aria-label={`Promote to ${roles[p]}`}
              autoFocus={i === 0}
              onClick={(event) => {
                event.stopPropagation()
                setPromotions(null)
                finish(promotions.find((move) => move.promotion === p)!)
              }}
            >
              <svg viewBox="0 0 40 40" aria-hidden="true">
                <use href={`#op-${legal.turnColor[0]}${p}`} />
              </svg>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
