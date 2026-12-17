// Non-interactive diagrams for Reduce and for comparing practice positions.
import { memo, useId } from 'react'
import type { Color } from '../pgn/types'

/** `mistake`: a move of yours that Stockfish judged a significant mistake. */
export type ArrowTone = 'keep' | 'drop' | 'engine' | 'played' | 'mistake'

export interface BoardArrow {
  key: string | number
  from: string
  to: string
  tone: ArrowTone
  focus?: boolean
}

interface Props {
  fen: string
  orientation: Color
  coordinates?: boolean
  lastMove?: { from: string; to: string } | null
  arrows?: BoardArrow[]
  highlights?: string[]
  /** The side to move is in check. */
  check?: boolean
  label?: string
}

const FILES = 'abcdefgh'
const S = 100 // square size in SVG units

function squareXY(sq: string, orientation: Color): [number, number] {
  const f = FILES.indexOf(sq[0])
  const r = Number(sq[1]) - 1
  return orientation === 'w' ? [f * S, (7 - r) * S] : [(7 - f) * S, r * S]
}

function pieces(fen: string): { sq: string; piece: string }[] {
  const out: { sq: string; piece: string }[] = []
  const rows = fen.split(' ')[0].split('/')
  rows.forEach((row, i) => {
    let f = 0
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') {
        f += Number(ch)
        continue
      }
      const color = ch === ch.toUpperCase() ? 'w' : 'b'
      out.push({ sq: `${FILES[f]}${8 - i}`, piece: color + ch.toLowerCase() })
      f++
    }
  })
  return out
}

export function Arrow({ a, orientation }: { a: BoardArrow; orientation: Color }) {
  const [x1, y1] = squareXY(a.from, orientation).map((v) => v + S / 2)
  const [x2, y2] = squareXY(a.to, orientation).map((v) => v + S / 2)
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy) || 1
  const ux = dx / len
  const uy = dy / len
  const head = a.focus ? 42 : 36
  const half = a.focus ? 24 : 20
  const tipX = x2 - ux * 6
  const tipY = y2 - uy * 6
  const bx = tipX - ux * head
  const by = tipY - uy * head
  const points = `${tipX},${tipY} ${bx - uy * half},${by + ux * half} ${bx + uy * half},${by - ux * half}`
  return (
    <g className={`arrow arrow-${a.tone}${a.focus ? ' arrow-focus' : ''}`}>
      <line x1={x1} y1={y1} x2={bx + ux} y2={by + uy} strokeWidth={a.focus ? 17 : 14} strokeLinecap="round" />
      <polygon points={points} />
    </g>
  )
}

function BoardImpl({ fen, orientation, lastMove, arrows = [], highlights, check, label, coordinates = true }: Props) {
  const checkId = useId()
  const placed = pieces(fen)
  const turn: Color = fen.split(' ')[1] === 'b' ? 'b' : 'w'
  const kingSq = check ? placed.find((p) => p.piece === `${turn}k`)?.sq : undefined
  const hasFocus = arrows.some((a) => a.focus)
  // Removed arrows underneath, kept ones above, the hovered one on top.
  const rank = (a: BoardArrow) => (a.focus ? 3 : a.tone === 'keep' ? 2 : a.tone === 'engine' ? 1 : 0)
  const ordered = [...arrows].sort((a, b) => rank(a) - rank(b))

  const squares = []
  const coords = []
  for (let r = 0; r < 8; r++) {
    for (let f = 0; f < 8; f++) {
      const sq = `${FILES[f]}${r + 1}`
      const [x, y] = squareXY(sq, orientation)
      const dark = (f + r) % 2 === 0
      squares.push(<rect key={sq} x={x} y={y} width={S} height={S} className={dark ? 'sq-dark' : 'sq-light'} />)
      const bottomRank = orientation === 'w' ? r === 0 : r === 7
      const leftFile = orientation === 'w' ? f === 0 : f === 7
      const cls = dark ? 'coord coord-on-dark' : 'coord coord-on-light'
      if (bottomRank)
        coords.push(
          <text key={`f${sq}`} x={x + S - 6} y={y + S - 7} textAnchor="end" className={cls}>
            {FILES[f]}
          </text>,
        )
      if (leftFile)
        coords.push(
          <text key={`r${sq}`} x={x + 5} y={y + 20} className={cls}>
            {r + 1}
          </text>,
        )
    }
  }

  const square = (sq: string, className: string, key = `${className}${sq}`) => {
    const [x, y] = squareXY(sq, orientation)
    return <rect key={key} x={x} y={y} width={S} height={S} className={className} />
  }

  const drawn = placed.map(({ sq, piece }) => {
    const [x, y] = squareXY(sq, orientation)
    return <use key={sq} href={`#op-${piece}`} x={x} y={y} width={S} height={S} className="piece" />
  })

  return (
    <svg className="board" viewBox={`0 0 ${8 * S} ${8 * S}`} role="img" aria-label={label ?? 'Chess board'}>
      <defs>
        <radialGradient id={checkId}>
          <stop offset="0%" stopColor="#ff0000" stopOpacity="1" />
          <stop offset="25%" stopColor="#e70000" stopOpacity="1" />
          <stop offset="90%" stopColor="#a90000" stopOpacity="0" />
        </radialGradient>
      </defs>
      {squares}
      {highlights?.map((sq) => {
        const [x, y] = squareXY(sq, orientation)
        return <rect key={sq} className="square-difference" x={x + 5} y={y + 5} width={90} height={90} rx={5} />
      })}
      {lastMove?.from && [square(lastMove.from, 'last-move'), square(lastMove.to, 'last-move')]}
      {kingSq &&
        (() => {
          const [x, y] = squareXY(kingSq, orientation)
          return <circle cx={x + S / 2} cy={y + S / 2} r={S / 2} fill={`url(#${checkId})`} />
        })()}
      {coordinates && coords}
      {drawn}
      <g className={hasFocus ? 'arrows has-focus' : 'arrows'}>
        {ordered.map((a) => (
          <Arrow key={a.key} a={a} orientation={orientation} />
        ))}
      </g>
    </svg>
  )
}

export const Board = memo(BoardImpl)
