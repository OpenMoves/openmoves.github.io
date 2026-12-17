// "Only with mistakes" in opponent deviations: only your significant mistakes after the
// deviation, within your move window, with the existing mistake rules (more than a pawn,
// missed or allowed mates), later mistakes included, the same mistake counted per game, and
// unscored moves left out instead of being called good or bad. Synthetic games only.

import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { PositionAnalysis } from '../src/engine/analysis'
import type { Score } from '../src/engine/uci'
import { parsePgn } from '../src/pgn/parse'
import { createLineChecker, readGameLine, type CheckedGame } from '../src/practice/gameCheck'
import {
  assessReply,
  countStatuses,
  episodeVerdict,
  evaluationPlan,
  groupDeviations,
  groupMistakes,
  type DeviationGroup,
  type EpisodeVerdict,
  type MoveVerdict,
  type OpponentDeviation,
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

function verdictsFor(groups: DeviationGroup[], window: number) {
  const plan = evaluationPlan(groups, window)
  const judge = (reply: ReplyMove): MoveVerdict => {
    const target = plan.targetOf(reply)
    const spec = RESULTS[positionKey(reply.fen)]
    if (!target || !spec) return assessReply(reply, target, undefined, 'w')
    const result: PositionAnalysis = {
      fen: target.fen, turn: 'w', movesDone: true, bestDone: true,
      moves: new Map(Object.entries(spec.moves).map(([uci, v]) => [uci, { uci, score: score(v), depth: 18 }])),
      best: { uci: spec.best[0], san: new Chess(reply.fen).move({ from: spec.best[0].slice(0, 2), to: spec.best[0].slice(2, 4) }).san,
        score: score(spec.best[1]), depth: 18 },
    }
    return assessReply(reply, target, result, 'w')
  }
  const map = new Map<OpponentDeviation, EpisodeVerdict>()
  for (const group of groups) for (const { deviation } of group.episodes) map.set(deviation, episodeVerdict(deviation, window, judge))
  return map
}

describe('your mistakes after a deviation', () => {
  it('keeps only your scored mistakes, later ones included, each move once per game', async () => {
    const groups = groupDeviations(await rows())
    expect(groups).toHaveLength(1)
    const [group] = groups
    expect(group.episodes).toHaveLength(7)
    const verdicts = verdictsFor(groups, 3)
    const mine = groupMistakes(group, verdicts)
    expect(mine.items.map((m) => [m.san, m.games.length, m.games.map((g) => g.nth)])).toEqual([
      // The same mistake in two games is one item, newest game first.
      ['Qd1', 2, [3, 3]],
      // Same count and place after the deviation: a missed mate before a pawn loss.
      ['Nxe5', 1, [2]],
      ['Ng5', 1, [2]],
    ])
    expect(mine.items[0].games.map((g) => g.row.sourceId)).toEqual(['lichess:later1xx', 'lichess:later2xx'])
    expect(mine.moves).toBe(4)
    expect(mine.games).toBe(4)
    expect(mine.items[0].verdict).toMatchObject({ status: 'scored', mistake: true, loss: 110, mate: null, best: { san: 'Qe3' } })
    expect(mine.items[1].verdict).toMatchObject({ mistake: true, loss: null, mate: 'misses mate', best: { san: 'h3', score: { mate: 7 } } })
    // The board shows the position before your move, from the game, with the moves since the deviation.
    const game = mine.items[0].games[0]
    expect(positionKey(mine.items[0].fen)).toBe(key('e4 e5 Nf3 d6 d4 exd4 Qxd4 Nc6'))
    expect(game.row.result.moves.slice(game.deviation.ply, game.reply.ply + 1).map((m) => m.san))
      .toEqual(['d6', 'd4', 'exd4', 'Qxd4', 'Nc6', 'Qd1'])
    expect(game.row.result.moves[game.reply.ply - 1]).toMatchObject({ san: 'Nc6', from: 'b8', to: 'c6' })
    // Good replies, unscored moves and pending positions are neither shown nor called good.
    expect(countStatuses(group.episodes.map(({ deviation }) => verdicts.get(deviation)!)))
      .toEqual({ mistake: 4, clean: 1, pending: 1, unscored: 1, none: 0 })
    const shown = new Set(mine.items.flatMap((m) => m.games.map((g) => g.row.sourceId)))
    expect([...shown].sort()).toEqual(['lichess:later1xx', 'lichess:later2xx', 'lichess:matexxxx', 'lichess:secondxx'])
  })

  it('honours the move window: a mistake beyond it is not shown or counted', async () => {
    const groups = groupDeviations(await rows())
    const two = groupMistakes(groups[0], verdictsFor(groups, 2))
    expect(two.items.map((m) => m.san)).toEqual(['Nxe5', 'Ng5'])
    expect([two.moves, two.games]).toEqual([2, 2])
    const one = groupMistakes(groups[0], verdictsFor(groups, 1))
    expect(one).toEqual({ items: [], moves: 0, games: 0 })
  })

  it('counts every mistake of a game in its window, not only the first', async () => {
    const check = createLineChecker(BOOK, 'w', false, true)
    const line = (await readGameLine('e4 e5 Nf3 d6 Bc4 Nf6 Ng5 Be7 Qf3'))!
    const row: CheckedGame = { number: 1, sourceId: 'lichess:twotwotw', time: start, white: 'me', black: 'x', date: '', error: '', ...check(line) }
    const groups = groupDeviations([row])
    const g7 = key('e4 e5 Nf3 d6 Bc4 Nf6 Ng5 Be7')
    RESULTS[g7] = { moves: { d1f3: -300 }, best: ['g5f7', 50] }
    try {
      const mine = groupMistakes(groups[0], verdictsFor(groups, 3))
      expect(mine.items.map((m) => [m.san, m.games[0].nth])).toEqual([['Ng5', 2], ['Qf3', 3]])
      expect([mine.moves, mine.games]).toEqual([2, 1])
    } finally {
      delete RESULTS[g7]
    }
  })
})
