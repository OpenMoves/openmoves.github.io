// Scoring deviation replies through the shared Stockfish analysis, with a scripted
// engine in place of the real worker: loading, partial output, stopping, depth changes
// and failures never produce a score. Synthetic positions only.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Chess } from 'chess.js'
import { parsePgn } from '../src/pgn/parse'
import { buildRepertoire, positionKey } from '../src/repertoire'
import { createLineChecker, type SavedLine } from '../src/practice/gameCheck'
import {
  assessReply,
  evaluationPlan,
  episodeVerdict,
  groupDeviations,
  type DeviationRow,
  type OpponentDeviation,
} from '../src/practice/opponentDeviations'

class FakeWorker {
  static all: FakeWorker[] = []
  sent: string[] = []
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  terminated = false
  search: { go: string; fen: string } | null = null
  private fen = ''
  constructor(readonly url: string) {
    FakeWorker.all.push(this)
  }
  postMessage(cmd: string) {
    this.sent.push(cmd)
    if (cmd === 'uci') this.later('id name FakeFish 1\nuciok')
    else if (cmd === 'isready') this.later('readyok')
    else if (cmd.startsWith('position fen ')) this.fen = cmd.slice('position fen '.length)
    else if (cmd.startsWith('go ')) this.search = { go: cmd, fen: this.fen }
    else if (cmd === 'stop') {
      this.search = null
      this.later('bestmove 0000')
    }
  }
  /** Engine output, as the worker would send it. */
  say(text: string) {
    if (!this.terminated) this.onmessage?.({ data: text })
  }
  finish(move: string) {
    this.search = null
    this.say('bestmove ' + move)
  }
  terminate() {
    this.terminated = true
  }
  private later(text: string) {
    queueMicrotask(() => this.say(text))
  }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

const BOOK = '1. e4 e5 2. Nf3 Nc6 *'
// The opponent plays 2...d6 instead of 2...Nc6. Your replies: 3.d4, then 4.Qxd4.
const GAME = ['e4', 'e5', 'Nf3', 'd6', 'd4', 'exd4', 'Qxd4']

function line(sans: string[]): SavedLine {
  const chess = new Chess()
  const positions = [positionKey(chess.fen())]
  const moves = sans.map((san) => {
    const move = chess.move(san)
    positions.push(positionKey(chess.fen()))
    return move.from + move.to + move.san
  })
  return { white: 'A', black: 'B', moveNo: 1, positions, moves }
}

function checked(bookPgn: string, sans: string[], color: 'w' | 'b') {
  const check = createLineChecker(buildRepertoire(parsePgn(bookPgn).games), color, false, true)
  const { result, deviation: scan } = check(line(sans))
  expect(scan?.kind).toBe('opponent')
  const row = { number: 1, white: 'A', black: 'B', date: '2026-01-01 00:00:00', time: 1, error: '', result, deviation: scan } as DeviationRow
  return { deviation: (scan as { episodes: OpponentDeviation[] }).episodes[0], groups: groupDeviations([row]) }
}

const deviationRows = () => checked(BOOK, GAME, 'w')

let analysis: typeof import('../src/engine/analysis')['analysis']

beforeEach(async () => {
  FakeWorker.all = []
  const store = new Map<string, string>()
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('document', { baseURI: 'http://127.0.0.1:5741/' })
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  })
  vi.resetModules()
  analysis = (await import('../src/engine/analysis')).analysis
})

afterEach(() => {
  analysis.setEnabled(false)
  vi.unstubAllGlobals()
})

describe('scoring replies with the shared engine', () => {
  it('scores only after both searches finish at the chosen depth', async () => {
    const { deviation, groups } = deviationRows()
    const plan = evaluationPlan(groups, 3)
    expect(plan.targets.map((t) => t.moves)).toEqual([['d2d4'], ['d1d4']])
    const [d4, qxd4] = deviation.replies
    const judge = (reply = d4) => {
      const target = plan.targetOf(reply)
      return assessReply(reply, target, target && analysis.get(target), 'w')
    }

    analysis.focus(plan.targets)
    expect(analysis.status).toBe('loading')
    expect(judge().status).toBe('pending')
    await tick()
    expect(analysis.status).toBe('ready')
    const worker = FakeWorker.all[0]
    expect(worker.url).toMatch(/^http:\/\/127\.0\.0\.1:5741\/engine\/stockfish-.*\.js$/)
    expect(worker.search).toEqual({ go: 'go depth 18 searchmoves d2d4', fen: d4.fen })

    // Partial output is shown nowhere as a verdict.
    worker.say('info depth 10 seldepth 12 multipv 1 score cp 30 nodes 1 pv d2d4 e5d4')
    expect(judge().status).toBe('pending')

    // Leaving the page (or Stop) interrupts the search: still no score.
    analysis.focus([])
    expect(worker.sent.at(-1)).toBe('stop')
    await tick()
    expect(worker.search).toBeNull()
    expect(judge().status).toBe('pending')

    // Coming back restarts the unfinished search.
    analysis.focus(plan.targets)
    expect(worker.search?.go).toBe('go depth 18 searchmoves d2d4')
    worker.say('info depth 18 seldepth 20 multipv 1 score cp 30 nodes 1 pv d2d4 e5d4')
    worker.finish('d2d4')
    expect(judge().status).toBe('pending')
    expect(worker.search).toEqual({ go: 'go depth 18', fen: d4.fen })
    worker.say('info depth 18 seldepth 20 multipv 1 score cp 160 nodes 1 pv f1c4')
    worker.finish('f1c4')
    expect(judge()).toMatchObject({ status: 'scored', loss: 130, mistake: true, best: { san: 'Bc4' }, depth: 18 })

    // The next position, from Black's reply, is searched next.
    expect(worker.search).toEqual({ go: 'go depth 18 searchmoves d1d4', fen: qxd4.fen })
    expect(judge(qxd4).status).toBe('pending')
    expect(episodeVerdict(deviation, 3, judge)).toMatchObject({ status: 'mistake', first: 0, stop: 'ended' })
    expect(episodeVerdict(deviation, 1, judge)).toMatchObject({ status: 'mistake', stop: 'window' })
  })

  it('does not reuse a score from another depth, and keeps it for when you switch back', async () => {
    const { deviation, groups } = deviationRows()
    const plan = evaluationPlan(groups, 1)
    const reply = deviation.replies[0]
    const judge = () => assessReply(reply, plan.targetOf(reply), analysis.get(plan.targetOf(reply)!), 'w')
    analysis.focus(plan.targets)
    await tick()
    const worker = FakeWorker.all[0]
    worker.say('info depth 18 multipv 1 score cp 20 pv d2d4')
    worker.finish('d2d4')
    worker.say('info depth 18 multipv 1 score cp 40 pv d2d4')
    worker.finish('d2d4')
    expect(judge()).toMatchObject({ status: 'scored', loss: 0, mistake: false })

    analysis.setDepth(22)
    expect(judge().status).toBe('pending')
    expect(worker.search?.go).toBe('go depth 22 searchmoves d2d4')
    analysis.setDepth(18)
    expect(judge()).toMatchObject({ status: 'scored', loss: 0 })
  })

  it('takes scores from the side to move and judges them from yours', async () => {
    // As Black: 1.e4 c5 prepared, the opponent plays 2.c3 instead of 2.Nf3.
    const { deviation, groups } = checked('1. e4 c5 2. Nf3 d6 *', ['e4', 'c5', 'c3', 'Nf6', 'e5'], 'b')
    const plan = evaluationPlan(groups, 3)
    const reply = deviation.replies[0]
    expect(reply.san).toBe('Nf6')
    analysis.focus(plan.targets)
    await tick()
    const worker = FakeWorker.all[0]
    // Stockfish reports for Black, the side to move: Nf6 is −0.50 for Black, d5 +0.20.
    worker.say('info depth 18 multipv 1 score cp -50 pv g8f6')
    worker.finish('g8f6')
    worker.say('info depth 18 multipv 1 score cp 20 pv d7d5')
    worker.finish('d7d5')
    const target = plan.targetOf(reply)!
    expect(analysis.get(target)!.moves.get('g8f6')!.score).toEqual({ cp: 50 })
    expect(assessReply(reply, target, analysis.get(target), 'b'))
      .toMatchObject({ status: 'scored', loss: 70, mistake: false, played: { cp: -50 }, best: { san: 'd5', score: { cp: 20 } } })
  })

  it('reports a failed engine and gives no score until a retry succeeds', async () => {
    const { deviation, groups } = deviationRows()
    const plan = evaluationPlan(groups, 1)
    const reply = deviation.replies[0]
    analysis.focus(plan.targets)
    FakeWorker.all[0].onerror?.()
    expect(analysis.status).toBe('failed')
    expect(assessReply(reply, plan.targetOf(reply), analysis.get(plan.targetOf(reply)!), 'w').status).toBe('pending')
    analysis.retry()
    await tick()
    expect(analysis.status).toBe('ready')
    expect(FakeWorker.all).toHaveLength(2)
    expect(FakeWorker.all[1].search?.go).toBe('go depth 18 searchmoves d2d4')
  })

  it('turning the engine off stops work and keeps finished scores', async () => {
    const { groups } = deviationRows()
    const plan = evaluationPlan(groups, 3)
    analysis.focus(plan.targets)
    await tick()
    const worker = FakeWorker.all[0]
    analysis.setEnabled(false)
    expect(worker.terminated).toBe(true)
    expect(analysis.status).toBe('off')
    analysis.focus(plan.targets)
    expect(FakeWorker.all).toHaveLength(1)
  })
})
