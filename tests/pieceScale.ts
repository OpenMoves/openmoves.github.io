// Piece scale: every piece is drawn at the size and place of the Cburnett set Lichess ships
// with Chessground (chessground.cburnett.css), on the static board and on Chessground alike.
// Measures shares of a square; reads only bundled assets and renders synthetic positions.
import lichessCss from '@lichess-org/chessground/assets/chessground.cburnett.css?raw'
import { createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { BOARD_SPRITE } from '../src/board/pieceFit'
import { PIECE_SPRITE } from '../src/board/pieceSprite'
import { TrainingBoard } from '../src/board/TrainingBoard'
import { Board } from '../src/ui/Board'
import { PieceSprite } from '../src/ui/Logo'

const NS = 'http://www.w3.org/2000/svg'
type Box = { w: number; h: number; top: number; bottom: number; cx: number }

function box(markup: string, size: number): Box {
  const svg = document.createElementNS(NS, 'svg')
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`)
  svg.setAttribute('width', '400')
  svg.setAttribute('height', '400')
  const g = document.createElementNS(NS, 'g')
  g.innerHTML = markup
  svg.append(g)
  document.body.append(svg)
  const b = g.getBBox()
  svg.remove()
  const r = (n: number) => Math.round((n / size) * 1e6) / 1e6
  return { w: r(b.width), h: r(b.height), top: r(b.y), bottom: r(b.y + b.height), cx: r(b.x + b.width / 2) }
}
const symbols = (sprite: string) => Object.fromEntries(Array.from(
  sprite.matchAll(/<symbol id="op-([wb][kqrbnp])"[^>]*>(.*?)<\/symbol>/g), ([, id, body]) => [id, box(body, 40)]))

const problems: string[] = []
const roles: Record<string, string> = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' }
const lichess: Record<string, Box> = {}
for (const m of lichessCss.matchAll(/piece\.(\w+)\.(white|black)\s*\{[^}]*url\(['"]?data:image\/svg\+xml;base64,([A-Za-z0-9+/=]+)/g)) {
  const svg = atob(m[3])
  const vb = /viewBox="([^"]+)"/.exec(svg)?.[1].split(/\s+/).map(Number) ?? [0, 0, 45, 45]
  lichess[(m[2] === 'white' ? 'w' : 'b') + roles[m[1]]] = box(svg.slice(svg.indexOf('>', svg.indexOf('<svg')) + 1, svg.lastIndexOf('</svg>')), vb[2])
}
const raw = symbols(PIECE_SPRITE)
const fitted = symbols(BOARD_SPRITE)
const rows = Object.keys(raw).sort().map((k) => ({ piece: k, raw: raw[k], fitted: fitted[k], lichess: lichess[k] }))
if (Object.keys(lichess).length !== 12 || rows.length !== 12) problems.push('expected 12 pieces in each set')
for (const { piece, fitted: f, lichess: l } of rows)
  for (const k of ['h', 'top', 'bottom', 'cx'] as const)
    if (!f || !l || Math.abs(f[k] - l[k]) > 0.004) problems.push(`${piece} ${k}: ${f?.[k]} vs Lichess ${l?.[k]}`)

// The static board, at 400px: each piece drawn is its fitted share of a 50px square.
const root = document.getElementById('root')!
root.style.width = '400px'
createRoot(root).render(createElement('div', null,
  createElement(PieceSprite),
  createElement(Board, { fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', orientation: 'w' }),
  createElement(TrainingBoard, { fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', color: 'w', enabled: false, onPlay() {} }),
))
await new Promise((ok) => setTimeout(ok, 400))
const board = document.querySelector('svg.board')!.getBoundingClientRect()
const square = board.width / 8
const drawn: Record<string, number> = {}
for (const id of ['wk', 'wp', 'bq', 'br']) {
  const use = document.querySelector(`svg.board use[href="#op-${id}"]`)
  const h = use ? use.getBoundingClientRect().height / square : NaN
  drawn[id] = Math.round(h * 1000) / 1000
  if (!(Math.abs(h - lichess[id].h) < 0.03)) problems.push(`static board ${id}: ${h} of a square, Lichess ${lichess[id].h}`)
}
// Chessground: the same fitted artwork across the whole square.
const king = document.querySelector('.training-board piece.white.king')
const image = king ? decodeURIComponent(getComputedStyle(king).backgroundImage) : ''
if (!image.includes('viewBox="0 0 40 40"') || !image.includes('scale(1.0074)')) problems.push('Chessground king is not the fitted sprite: ' + image.slice(0, 160))

;(window as unknown as { __metrics: unknown }).__metrics = { rows, drawn, square, problems }
console.log(JSON.stringify({ drawn, problems }))
document.title = problems.length ? 'FAIL piece scale: ' + problems.join('; ') : 'PASS piece scale matches Lichess on both boards'
