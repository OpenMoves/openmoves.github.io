// Scoring deviation replies through the shared Stockfish analysis, with a scripted
// engine in place of the real worker: Stockfish's best move first at the scoring depth, then
// only your move when it differs. Loading, partial output, stopping, depth changes and
// failures never produce a score. Scores are kept in the app's store for the next visit.
// Synthetic positions only.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Chess } from 'chess.js'
import stockfishPackage from 'stockfish/package.json'
import type { SavedScores } from '../src/engine/analysis'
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
import { memoryKV, StaleDataError, type KV } from '../src/storage/kv'
import { SCORES_KEY } from '../src/storage/registry'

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

let engine: typeof import('../src/engine/analysis')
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
  engine = await import('../src/engine/analysis')
  analysis = engine.analysis
})

afterEach(() => {
  analysis.setEnabled(false)
  vi.unstubAllGlobals()
})

describe('scoring replies with the shared engine', () => {
  it('searches Stockfish\'s best first at the scoring depth, then only a different move of yours', async () => {
    const { deviation, groups } = deviationRows()
    const plan = evaluationPlan(groups, 3, undefined, 12)
    expect(plan.targets.map((t) => [t.moves, t.depth])).toEqual([[['d2d4'], 12], [['d1d4'], 12]])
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
    expect(worker.search).toEqual({ go: 'go depth 12', fen: d4.fen })

    // Partial output is shown nowhere as a verdict.
    worker.say('info depth 8 seldepth 12 multipv 1 score cp 150 nodes 1 pv f1c4')
    expect(judge().status).toBe('pending')

    // Leaving the page (or Stop) interrupts the search: still no score.
    analysis.focus([])
    expect(worker.sent.at(-1)).toBe('stop')
    await tick()
    expect(worker.search).toBeNull()
    expect(judge().status).toBe('pending')

    // Coming back restarts the unfinished search.
    analysis.focus(plan.targets)
    expect(worker.search?.go).toBe('go depth 12')
    worker.say('info depth 12 seldepth 20 multipv 1 score cp 160 nodes 1 pv f1c4')
    worker.finish('f1c4')
    // Stockfish prefers another move: yours is searched next, alone.
    expect(judge().status).toBe('pending')
    expect(worker.search).toEqual({ go: 'go depth 12 searchmoves d2d4', fen: d4.fen })
    worker.say('info depth 12 seldepth 20 multipv 1 score cp 30 nodes 1 pv d2d4 e5d4')
    worker.finish('d2d4')
    expect(judge()).toMatchObject({ status: 'scored', loss: 130, mistake: true, best: { san: 'Bc4' }, depth: 12 })

    // The next position, from Black's reply, is searched next.
    expect(worker.search).toEqual({ go: 'go depth 12', fen: qxd4.fen })
    expect(judge(qxd4).status).toBe('pending')
    expect(episodeVerdict(deviation, 3, judge)).toMatchObject({ status: 'mistake', first: 0, stop: 'ended' })
    expect(episodeVerdict(deviation, 1, judge)).toMatchObject({ status: 'mistake', stop: 'window' })
  })

  it('needs one search when you played Stockfish\'s move', async () => {
    const { deviation, groups } = deviationRows()
    const plan = evaluationPlan(groups, 1, undefined, 12)
    const reply = deviation.replies[0]
    const judge = () => assessReply(reply, plan.targetOf(reply), analysis.get(plan.targetOf(reply)!), 'w')
    analysis.focus(plan.targets)
    await tick()
    const worker = FakeWorker.all[0]
    worker.say('info depth 12 multipv 1 score cp 40 pv d2d4')
    worker.finish('d2d4')
    expect(judge()).toMatchObject({ status: 'scored', loss: 0, mistake: false, played: { cp: 40 }, depth: 12 })
    expect(worker.search).toBeNull()
    expect(worker.sent.filter((c) => c.startsWith('go '))).toEqual(['go depth 12'])
  })

  it('checks a move tried on the board with one search, and Stockfish\'s own move with none', async () => {
    const { deviation, groups } = deviationRows()
    const plan = evaluationPlan(groups, 1, undefined, 12)
    const reply = deviation.replies[0]
    const main = plan.targetOf(reply)!
    analysis.focus(plan.targets)
    await tick()
    const worker = FakeWorker.all[0]
    worker.say('info depth 12 multipv 1 score cp 160 pv f1c4')
    worker.finish('f1c4')
    worker.say('info depth 12 multipv 1 score cp 30 pv d2d4')
    worker.finish('d2d4')
    expect(worker.search).toBeNull()
    const goes = () => worker.sent.filter((c) => c.startsWith('go '))
    const tried = (uci: string) => ({ fen: main.fen, moves: [uci], depth: 12 })
    const judge = (uci: string) => assessReply({ ...reply, uci }, tried(uci), analysis.get(tried(uci)), 'w')

    // Stockfish's choice is known already: only the move is searched.
    analysis.focus([tried('b1c3'), ...plan.targets])
    expect(worker.search).toEqual({ go: 'go depth 12 searchmoves b1c3', fen: reply.fen })
    expect(judge('b1c3').status).toBe('pending')
    worker.say('info depth 12 multipv 1 score cp 90 pv b1c3')
    worker.finish('b1c3')
    expect(judge('b1c3')).toMatchObject({ status: 'scored', loss: 70, mistake: false, best: { san: 'Bc4' } })
    expect(goes()).toEqual(['go depth 12', 'go depth 12 searchmoves d2d4', 'go depth 12 searchmoves b1c3'])

    // Stockfish's own move needs no search, and neither does a move scored before.
    analysis.focus([tried('f1c4'), ...plan.targets])
    expect(judge('f1c4')).toMatchObject({ status: 'scored', loss: 0, mistake: false, played: { cp: 160 } })
    analysis.focus([tried('d2d4'), ...plan.targets])
    expect(judge('d2d4')).toMatchObject({ status: 'scored', loss: 130, mistake: true })
    expect(worker.search).toBeNull()
    expect(goes()).toHaveLength(3)
  })

  it('keeps the moves already scored when a position gains a move', async () => {
    const { deviation, groups } = deviationRows()
    const plan = evaluationPlan(groups, 1, undefined, 12)
    const reply = deviation.replies[0]
    const main = plan.targetOf(reply)!
    analysis.focus(plan.targets)
    await tick()
    const worker = FakeWorker.all[0]
    worker.say('info depth 12 multipv 1 score cp 160 pv f1c4')
    worker.finish('f1c4')
    worker.say('info depth 12 multipv 1 score cp 30 pv d2d4')
    worker.finish('d2d4')
    // Another game played 3.Nc3 here: one search, for that move alone.
    const grown = { fen: main.fen, moves: ['b1c3', 'd2d4'], depth: 12 }
    analysis.focus([grown])
    expect(worker.search).toEqual({ go: 'go depth 12 searchmoves b1c3', fen: reply.fen })
    worker.say('info depth 12 multipv 1 score cp -20 pv b1c3')
    worker.finish('b1c3')
    expect(assessReply({ ...reply, uci: 'b1c3' }, grown, analysis.get(grown), 'w')).toMatchObject({ status: 'scored', loss: 180, mistake: true })
    expect(assessReply(reply, grown, analysis.get(grown), 'w')).toMatchObject({ status: 'scored', loss: 130, mistake: true })
    // A different depth is a different search.
    analysis.focus([{ ...grown, depth: 14 }])
    expect(worker.search).toEqual({ go: 'go depth 14', fen: reply.fen })
  })

  it('keeps the scoring depth apart from Evaluation\'s, and keeps each depth\'s scores', async () => {
    const { deviation, groups } = deviationRows()
    const reply = deviation.replies[0]
    const at = (depth: number) => {
      const plan = evaluationPlan(groups, 1, undefined, depth)
      return { plan, judge: () => assessReply(reply, plan.targetOf(reply), analysis.get(plan.targetOf(reply)!), 'w') }
    }
    const twelve = at(12)
    analysis.focus(twelve.plan.targets)
    await tick()
    const worker = FakeWorker.all[0]
    worker.say('info depth 12 multipv 1 score cp 40 pv d2d4')
    worker.finish('d2d4')
    expect(twelve.judge()).toMatchObject({ status: 'scored', loss: 0 })

    // Evaluation's depth changes nothing here.
    analysis.setDepth(22)
    expect(twelve.judge()).toMatchObject({ status: 'scored', loss: 0, depth: 12 })
    expect(worker.search).toBeNull()

    // Another scoring depth is scored again, and switching back needs no search.
    const fourteen = at(14)
    expect(fourteen.judge().status).toBe('pending')
    analysis.focus(fourteen.plan.targets)
    expect(worker.search?.go).toBe('go depth 14')
    analysis.focus(twelve.plan.targets)
    expect(twelve.judge()).toMatchObject({ status: 'scored', loss: 0, depth: 12 })
  })

  it('without a scoring depth, uses Evaluation\'s: your moves first, then the open search', async () => {
    const { deviation, groups } = deviationRows()
    const plan = evaluationPlan(groups, 1)
    const reply = deviation.replies[0]
    const judge = () => assessReply(reply, plan.targetOf(reply), analysis.get(plan.targetOf(reply)!), 'w')
    analysis.focus(plan.targets)
    await tick()
    const worker = FakeWorker.all[0]
    expect(worker.search?.go).toBe('go depth 18 searchmoves d2d4')
    worker.say('info depth 18 multipv 1 score cp 20 pv d2d4')
    worker.finish('d2d4')
    expect(worker.search?.go).toBe('go depth 18')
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
    const plan = evaluationPlan(groups, 3, undefined, 12)
    const reply = deviation.replies[0]
    expect(reply.san).toBe('Nf6')
    analysis.focus(plan.targets)
    await tick()
    const worker = FakeWorker.all[0]
    // Stockfish reports for Black, the side to move: d5 +0.20 for Black, then Nf6 −0.50.
    worker.say('info depth 12 multipv 1 score cp 20 pv d7d5')
    worker.finish('d7d5')
    expect(worker.search?.go).toBe('go depth 12 searchmoves g8f6')
    worker.say('info depth 12 multipv 1 score cp -50 pv g8f6')
    worker.finish('g8f6')
    const target = plan.targetOf(reply)!
    expect(analysis.get(target)!.moves.get('g8f6')!.score).toEqual({ cp: 50 })
    expect(assessReply(reply, target, analysis.get(target), 'b'))
      .toMatchObject({ status: 'scored', loss: 70, mistake: false, played: { cp: -50 }, best: { san: 'd5', score: { cp: 20 } } })
  })

  it('reports a failed engine and gives no score until a retry succeeds', async () => {
    const { deviation, groups } = deviationRows()
    const plan = evaluationPlan(groups, 1, undefined, 12)
    const reply = deviation.replies[0]
    analysis.focus(plan.targets)
    FakeWorker.all[0].onerror?.()
    expect(analysis.status).toBe('failed')
    expect(assessReply(reply, plan.targetOf(reply), analysis.get(plan.targetOf(reply)!), 'w').status).toBe('pending')
    analysis.retry()
    await tick()
    expect(analysis.status).toBe('ready')
    expect(FakeWorker.all).toHaveLength(2)
    expect(FakeWorker.all[1].search?.go).toBe('go depth 12')
  })

  it('turning the engine off stops work and keeps finished scores', async () => {
    const { groups } = deviationRows()
    const plan = evaluationPlan(groups, 3, undefined, 12)
    analysis.focus(plan.targets)
    await tick()
    const worker = FakeWorker.all[0]
    analysis.setEnabled(false)
    expect(worker.terminated).toBe(true)
    expect(analysis.status).toBe('off')
    analysis.focus(plan.targets)
    expect(FakeWorker.all).toHaveLength(1)
  })

  it('scores in the background: a board on screen is searched first', async () => {
    const { deviation, groups } = deviationRows()
    const plan = evaluationPlan(groups, 1, undefined, 12)
    const board = deviation.replies[0].fen
    const stop = analysis.watchLines(board, 3)
    analysis.focus(plan.targets)
    await tick()
    const worker = FakeWorker.all[0]
    // The board's lines at Evaluation's depth, then the scoring at its own.
    expect(worker.search).toEqual({ go: 'go depth 18', fen: board })
    worker.say('info depth 18 multipv 1 score cp 30 pv d2d4')
    worker.finish('d2d4')
    expect(worker.search).toEqual({ go: 'go depth 12', fen: board })
    stop()
  })

  it('lets the engine go once the page stops scoring', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { groups } = deviationRows()
      const plan = evaluationPlan(groups, 1, undefined, 12)
      analysis.focus(plan.targets)
      await vi.advanceTimersByTimeAsync(0)
      const worker = FakeWorker.all[0]
      worker.say('info depth 12 multipv 1 score cp 160 pv f1c4')
      worker.finish('f1c4')
      worker.say('info depth 12 multipv 1 score cp 30 pv d2d4')
      worker.finish('d2d4')
      analysis.focus([])
      await vi.advanceTimersByTimeAsync(31_000)
      expect(worker.terminated).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('keeping scores between visits', () => {
  const ENGINE = stockfishPackage.version
  /** Stockfish after 2...d6 at depth 12: 3.Bc4 +1.60, and 3.d4 +0.30. */
  const KEPT = { best: { uci: 'f1c4', san: 'Bc4', score: { cp: 160 }, depth: 12 }, moves: { d2d4: { score: { cp: 30 }, depth: 12 } } }
  let page: EventTarget & { baseURI: string; visibilityState: string }

  beforeEach(() => {
    page = Object.assign(new EventTarget(), { baseURI: 'http://127.0.0.1:5741/', visibilityState: 'visible' })
    vi.stubGlobal('document', page)
    vi.stubGlobal('window', new EventTarget())
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function setup() {
    const { deviation, groups } = deviationRows()
    const plan = evaluationPlan(groups, 1, undefined, 12)
    const reply = deviation.replies[0]
    const target = plan.targetOf(reply)!
    const judge = () => assessReply(reply, target, analysis.get(target), 'w')
    return { plan, reply, id: '12|' + positionKey(reply.fen), judge }
  }

  /** Scores 3.d4 as KEPT says, with two searches. */
  async function score(plan: ReturnType<typeof setup>['plan']) {
    analysis.focus(plan.targets)
    await tick()
    const worker = FakeWorker.all.at(-1)!
    worker.say('info depth 12 multipv 1 score cp 160 pv f1c4')
    worker.finish('f1c4')
    worker.say('info depth 12 multipv 1 score cp 30 pv d2d4')
    worker.finish('d2d4')
  }

  /** The page goes to the background, or is reloaded or closed. */
  async function hide() {
    page.visibilityState = 'hidden'
    page.dispatchEvent(new Event('visibilitychange'))
    await tick()
  }

  /** The next visit: a new engine that keeps its scores in `kv`. */
  async function reload(kv: KV) {
    analysis.focus([])
    vi.resetModules()
    engine = await import('../src/engine/analysis')
    analysis = engine.analysis
    analysis.keepScores(kv)
    await tick()
  }

  const searches = (from = 0) => FakeWorker.all.slice(from).flatMap((w) => w.sent.filter((cmd) => cmd.startsWith('go ')))

  it('starts from the scores of an earlier visit: no search after a reload', async () => {
    const kv = memoryKV(true)
    analysis.keepScores(kv)
    await tick()
    const { plan, reply, id, judge } = setup()
    await score(plan)
    expect(judge()).toMatchObject({ status: 'scored', loss: 130, mistake: true })
    await hide()
    expect(await kv.get(SCORES_KEY)).toEqual({ engine: ENGINE, positions: { [id]: { ...KEPT, at: expect.any(Number) } } })

    await reload(kv)
    const before = FakeWorker.all.length
    analysis.focus(plan.targets)
    await tick()
    expect(searches(before)).toEqual([])
    expect(judge()).toMatchObject({ status: 'scored', loss: 130, mistake: true, depth: 12 })
    // A move tried on the board there: one search, for that move alone.
    analysis.focus([{ fen: reply.fen, moves: ['b1c3'], depth: 12 }])
    await tick()
    expect(searches(before)).toEqual(['go depth 12 searchmoves b1c3'])
  })

  it('saves new scores a moment later, with those another tab saved meanwhile', async () => {
    const kv = memoryKV(true)
    analysis.keepScores(kv)
    await tick()
    const { plan, id } = setup()
    analysis.focus(plan.targets)
    await tick()
    const worker = FakeWorker.all[0]
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    worker.say('info depth 12 multipv 1 score cp 160 pv f1c4')
    worker.finish('f1c4')
    worker.say('info depth 12 multipv 1 score cp 30 pv d2d4')
    worker.finish('d2d4')
    const other = { best: { uci: 'g1f3', san: 'Nf3', score: { cp: 25 }, depth: 12 }, moves: {}, at: 1 }
    await kv.put({ [SCORES_KEY]: { engine: ENGINE, positions: { '12|another': other } } })
    await vi.advanceTimersByTimeAsync(engine.SAVE_DELAY - 1)
    expect(Object.keys((await kv.get<SavedScores>(SCORES_KEY))!.positions)).toEqual(['12|another'])
    await vi.advanceTimersByTimeAsync(1)
    vi.useRealTimers()
    await tick()
    expect((await kv.get<SavedScores>(SCORES_KEY))!.positions).toEqual({ '12|another': other, [id]: { ...KEPT, at: expect.any(Number) } })
  })

  it('waits for the kept scores before scoring, and starts from them', async () => {
    const { plan, reply, id, judge } = setup()
    const kv = memoryKV(true)
    // An earlier visit found Stockfish's choice; 3.d4 wasn't scored then.
    await kv.put({ [SCORES_KEY]: { engine: ENGINE, positions: { [id]: { ...KEPT, moves: {}, at: 1 } } } })
    let open!: () => void
    const opened = new Promise<void>((resolve) => (open = resolve))
    analysis.keepScores({
      ...kv,
      async get<T>(key: string) {
        await opened
        return kv.get<T>(key)
      },
    })
    analysis.focus(plan.targets)
    await tick()
    expect(analysis.status).toBe('ready')
    expect(searches()).toEqual([])
    expect(judge().status).toBe('pending')
    open()
    await tick()
    const worker = FakeWorker.all[0]
    expect(worker.search).toEqual({ go: 'go depth 12 searchmoves d2d4', fen: reply.fen })
    worker.say('info depth 12 multipv 1 score cp 30 pv d2d4')
    worker.finish('d2d4')
    expect(judge()).toMatchObject({ status: 'scored', loss: 130, mistake: true })
  })

  it('ignores scores from another Stockfish build, and damaged ones', async () => {
    const { plan, reply, id } = setup()
    const unusable = [
      { engine: '0.0.0-other', positions: { [id]: { ...KEPT, at: 1 } } },
      { engine: ENGINE, positions: { [id]: { ...KEPT, best: { ...KEPT.best, score: { cp: '160' } }, at: 1 } } },
      { engine: ENGINE, positions: { [id]: { ...KEPT, moves: { d2d4: { score: { cp: 30, mate: 3 }, depth: 12 } }, at: 1 } } },
      { engine: ENGINE, positions: { [id]: KEPT } },
      { engine: ENGINE, positions: null },
      'not scores',
    ]
    for (const kept of unusable) {
      const kv = memoryKV(true)
      await kv.put({ [SCORES_KEY]: kept })
      await reload(kv)
      analysis.focus(plan.targets)
      await tick()
      expect(FakeWorker.all.at(-1)!.search, JSON.stringify(kept)).toEqual({ go: 'go depth 12', fen: reply.fen })
    }
  })

  it('keeps the most recently scored positions, up to the limit', async () => {
    const kv = memoryKV(true)
    const old = (at: number) => ({ best: { uci: 'e2e4', san: 'e4', score: { cp: 20 }, depth: 12 }, moves: {}, at })
    const positions = Object.fromEntries(Array.from({ length: engine.SAVED_LIMIT }, (_, i) => [`12|old ${i}`, old(i + 1)]))
    await kv.put({ [SCORES_KEY]: { engine: ENGINE, positions } })
    analysis.keepScores(kv)
    await tick()
    const { plan, id } = setup()
    await score(plan)
    await hide()
    const kept = (await kv.get<SavedScores>(SCORES_KEY))!.positions
    expect(Object.keys(kept)).toHaveLength(engine.SAVED_LIMIT)
    expect(kept['12|old 0']).toBeUndefined()
    expect(kept['12|old 1']).toEqual(old(2))
    expect(kept[id]).toMatchObject(KEPT)
  })

  it('goes on scoring when saving fails, as in a tab left behind by a delete', async () => {
    const kv = memoryKV(true)
    analysis.keepScores({
      ...kv,
      async put() {
        throw new StaleDataError()
      },
    })
    await tick()
    const { plan, judge } = setup()
    await score(plan)
    await hide()
    expect(judge()).toMatchObject({ status: 'scored', loss: 130 })
    expect(await kv.get(SCORES_KEY)).toBeUndefined()
  })

  it('keeps nothing in a temporary session, and doesn\'t wait for it', async () => {
    const kv = memoryKV(false)
    analysis.keepScores(kv)
    const { plan, judge } = setup()
    await score(plan)
    await hide()
    expect(judge().status).toBe('scored')
    expect(await kv.keys()).toEqual([])
  })
})
