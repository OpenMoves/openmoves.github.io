// Opponent deviations: the positions where you made a significant mistake in your next few
// moves after your opponent left your repertoire, with the existing mistake rules (more than a
// pawn, missed or allowed mates), later mistakes included, each game counted once per position,
// and unscored moves left out instead of being called good or bad. Synthetic games only.

import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { PositionAnalysis } from '../src/engine/analysis'
import type { Score } from '../src/engine/uci'
import { parsePgn } from '../src/pgn/parse'
import { createLineChecker, type CheckedGame } from '../src/practice/gameCheck'
import { episodeVerdict } from './episodes'
import { readGameLine } from './pgn'
import {
  assessReply,
  evaluationPlan,
  groupDeviations,
  rankMistakes,
  replyPositions,
  type DeviationGroup,
  type MoveVerdict,
  type ReplyMove,
} from '../src/practice/opponentDeviations'
import { buildRepertoire, positionKey } from '../src/repertoire'

const BOOK = buildRepertoire(parsePgn('1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 *').games)
const start = Date.parse('2026-12-01T00:00:00Z')

const key = (sans: string) => {
  const chess = new Chess()
  for (const san of sans.split(' ')) chess.move(san)
  return positionKey(chess.fen())
}

// Stockfish's scripted results, White's point of view (you are White): each scored move, then
// the best move. A position missing here is not scored yet.
type Value = number | `mate ${number}`
const score = (v: Value): Score => (typeof v === 'number' ? { cp: v } : { mate: Number(v.slice(5)) })
const RESULTS: Record<string, { moves: Record<string, Value>; best: [string, Value] }> = {
  [key('e4 e5 Nf3 d6')]: { moves: { d2d4: 45, f1c4: 35, h2h3: 30 }, best: ['d2d4', 45] },
  [key('e4 e5 Nf3 d6 d4 exd4')]: { moves: { d1d4: 20 }, best: ['f3d4', 40] },
  // A later mistake: your third move after the deviation.
  [key('e4 e5 Nf3 d6 d4 exd4 Qxd4 Nc6')]: { moves: { d4d1: -80 }, best: ['d4e3', 30] },
  [key('e4 e5 Nf3 d6 Bc4 Nf6')]: { moves: { f3g5: -120 }, best: ['d2d3', 20] },
  // A missed (scripted) forced mate, also on your second move.
  [key('e4 e5 Nf3 d6 Bc4 Bg4')]: { moves: { f3e5: 0 }, best: ['h2h3', 'mate 7'] },
  [key('e4 e5 Nf3 d6 d4 Bg4')]: { moves: { d4e5: 60 }, best: ['d4e5', 60] },
  // No usable score for the move played: neither good nor bad.
  [key('e4 e5 Nf3 d6 h3 Nf6')]: { moves: {}, best: ['b1c3', 20] },
}

const GAMES: [string, string][] = [
  ['later1', 'e4 e5 Nf3 d6 d4 exd4 Qxd4 Nc6 Qd1 Nf6'],
  ['second', 'e4 e5 Nf3 d6 Bc4 Nf6 Ng5 d5'],
  ['later2', 'e4 e5 Nf3 d6 d4 exd4 Qxd4 Nc6 Qd1 Be7'],
  ['clean', 'e4 e5 Nf3 d6 d4 Bg4 dxe5'],
  ['mate', 'e4 e5 Nf3 d6 Bc4 Bg4 Nxe5'],
  ['noscore', 'e4 e5 Nf3 d6 h3 Nf6 Nc3'],
  ['pending', 'e4 e5 Nf3 d6 d4 Nf6 dxe5'],
]

async function rows(): Promise<CheckedGame[]> {
  const check = createLineChecker(BOOK, 'w', false, true)
  const out: CheckedGame[] = []
  let n = 0
  for (const [id, moves] of GAMES) {
    const line = (await readGameLine(moves))!
    // Listed newest first.
    out.push({ number: ++n, sourceId: 'lichess:' + id.padEnd(8, 'x').slice(0, 8), time: start - n * 1000,
      white: 'me', black: 'opp' + n, date: '2026-12-0' + n, error: '', ...check(line) })
  }
  return out
}

function judgeFor(groups: DeviationGroup[], window: number) {
  const plan = evaluationPlan(groups, window)
  return (reply: ReplyMove): MoveVerdict => {
    const target = plan.targetOf(reply)
    const spec = RESULTS[positionKey(reply.fen)]
    if (!target || !spec) return assessReply(reply, target, undefined, 'w')
    const result: PositionAnalysis = {
      fen: target.fen, turn: 'w', searched: 18, movesDone: true, bestDone: true,
      moves: new Map(Object.entries(spec.moves).map(([uci, v]) => [uci, { uci, score: score(v), depth: 18 }])),
      best: { uci: spec.best[0], san: new Chess(reply.fen).move({ from: spec.best[0].slice(0, 2), to: spec.best[0].slice(2, 4) }).san,
        score: score(spec.best[1]), depth: 18 },
    }
    return assessReply(reply, target, result, 'w')
  }
}

function ranked(groups: DeviationGroup[], window: number) {
  return rankMistakes(replyPositions(groups, window), judgeFor(groups, window))
}

describe('your mistakes after a deviation, by position', () => {
  it('lists each position where you made a scored mistake, later moves included, each game once', async () => {
    const groups = groupDeviations(await rows())
    expect(groups).toHaveLength(1)
    expect(groups[0].episodes).toHaveLength(7)
    const list = ranked(groups, 3)
    expect(list.map(({ position, mistakes }) => [position.key, mistakes.map((v) => [v.reply.san, v.nth]), position.visits.length])).toEqual([
      // The same position in two games: two mistakes of two visits, newest game first.
      [key('e4 e5 Nf3 d6 d4 exd4 Qxd4 Nc6'), [['Qd1', 3], ['Qd1', 3]], 2],
      // One mistake each: the latest mistake first (a pawn loss newer than the missed mate).
      [key('e4 e5 Nf3 d6 Bc4 Nf6'), [['Ng5', 2]], 1],
      [key('e4 e5 Nf3 d6 Bc4 Bg4'), [['Nxe5', 2]], 1],
    ])
    expect(list[0].mistakes.map((v) => v.row.sourceId)).toEqual(['lichess:later1xx', 'lichess:later2xx'])
    const judge = judgeFor(groups, 3)
    expect(judge(list[0].mistakes[0].reply)).toMatchObject({ status: 'scored', mistake: true, loss: 110, mate: null, best: { san: 'Qe3' } })
    expect(judge(list[2].mistakes[0].reply)).toMatchObject({ mistake: true, loss: null, mate: 'misses mate', best: { san: 'h3', score: { mate: 7 } } })
    // The board shows the position before your move, from the game, with the moves since the deviation.
    const visit = list[0].mistakes[0]
    expect(positionKey(list[0].position.fen)).toBe(key('e4 e5 Nf3 d6 d4 exd4 Qxd4 Nc6'))
    expect(visit.row.result.moves.slice(visit.deviation.ply, visit.reply.ply + 1).map((m) => m.san))
      .toEqual(['d6', 'd4', 'exd4', 'Qxd4', 'Nc6', 'Qd1'])
    expect(visit.row.result.moves[visit.reply.ply - 1]).toMatchObject({ san: 'Nc6', from: 'b8', to: 'c6' })
    // Good replies, unscored moves and pending positions never flag a position.
    expect(groups[0].episodes.map(({ deviation }) => episodeVerdict(deviation, 3, judge).status).sort())
      .toEqual(['clean', 'mistake', 'mistake', 'mistake', 'mistake', 'pending', 'unscored'])
    const shown = new Set(list.flatMap((m) => m.mistakes.map((v) => v.row.sourceId)))
    expect([...shown].sort()).toEqual(['lichess:later1xx', 'lichess:later2xx', 'lichess:matexxxx', 'lichess:secondxx'])
    // The first position after the deviation was reached in every game, without a mistake.
    const positions = replyPositions(groups, 3)
    expect(positions.find((p) => p.key === key('e4 e5 Nf3 d6'))?.visits).toHaveLength(7)
  })

  it('honours the move window: a mistake beyond it is not shown or counted', async () => {
    const groups = groupDeviations(await rows())
    expect(ranked(groups, 2).map(({ mistakes }) => mistakes.map((v) => v.reply.san))).toEqual([['Ng5'], ['Nxe5']])
    expect(ranked(groups, 1)).toEqual([])
    // Your second move after the deviation is two plies after the first, and so on.
    const plies = (window: number) => replyPositions(groups, window).flatMap((p) => p.visits.map((v) => v.reply.ply - v.deviation.ply))
    expect([...new Set(plies(1))]).toEqual([1])
    expect([...new Set(plies(3))].sort()).toEqual([1, 3, 5])
  })

  it('counts every mistake of a game in its window, not only the first', async () => {
    const check = createLineChecker(BOOK, 'w', false, true)
    const line = (await readGameLine('e4 e5 Nf3 d6 Bc4 Nf6 Ng5 Be7 Qf3'))!
    const row: CheckedGame = { number: 1, sourceId: 'lichess:twotwotw', time: start, white: 'me', black: 'x', date: '', error: '', ...check(line) }
    const groups = groupDeviations([row])
    const g7 = key('e4 e5 Nf3 d6 Bc4 Nf6 Ng5 Be7')
    RESULTS[g7] = { moves: { d1f3: -300 }, best: ['g5f7', 50] }
    try {
      const list = ranked(groups, 3)
      expect(list.map(({ mistakes }) => mistakes.map((v) => [v.reply.san, v.nth]))).toEqual([[['Ng5', 2]], [['Qf3', 3]]])
    } finally {
      delete RESULTS[g7]
    }
  })
})
