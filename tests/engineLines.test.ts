// Stockfish's top lines for a Review board (MultiPV): one search per position, shared with
// the bar, only ever the position on the board, released when nobody shows it, and never in
// the way of Reduce. A scripted UCI worker decides when each search reports and ends.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Analysis, analysis, type Target } from '../src/engine/analysis'
import { engineView, setEvaluation } from '../src/engine/evaluation'
import { BoardEngine, EngineArea, lineMoves } from '../src/ui/Evaluation'

vi.hoisted(() => vi.stubGlobal('localStorage', undefined))

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
const E4E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'
const D4 = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1'
/** White to move, in check, with a single legal move. */
const ONE = '7k/8/8/8/8/8/6q1/7K w - - 0 1'
/** Black to move on move 3 (after 3.Nc3). */
const MOVE3 = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/2N2N2/PPPP1PPP/R1BQKB1R b KQkq - 3 3'

class FakeWorker {
  static all: FakeWorker[] = []
  onmessage: ((e: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  terminated = false
  /** Every `go`, with its position and the MultiPV it was asked for. */
  searches: { fen: string; multipv: number; go: string }[] = []
  stops = 0
  /** Off: the test plays the lines still in flight, then bestmove, itself. */
  autoStop = true
  private fen = ''
  private multipv = 1

  constructor(readonly url: string) {
    FakeWorker.all.push(this)
  }

  postMessage(cmd: string) {
    if (cmd === 'uci') this.reply('id name Fakefish 1', 'uciok')
    else if (cmd === 'isready') this.reply('readyok')
    else if (cmd.startsWith('setoption name MultiPV value ')) this.multipv = Number(cmd.split(' ').at(-1))
    else if (cmd.startsWith('position fen ')) this.fen = cmd.slice('position fen '.length)
    else if (cmd.startsWith('go ')) this.searches.push({ fen: this.fen, multipv: this.multipv, go: cmd })
    else if (cmd === 'stop') {
      this.stops++
      if (this.autoStop) this.reply('bestmove e2e4')
    }
  }

  terminate() {
    this.terminated = true
  }

  reply(...lines: string[]) {
    queueMicrotask(() => {
      if (!this.terminated) for (const data of lines) this.onmessage?.({ data })
    })
  }

  info(depth: number, multipv: number, score: string, pv: string) {
    this.reply(`info depth ${depth} seldepth ${depth} multipv ${multipv} score ${score} nodes 10 pv ${pv}`)
  }

  finish(move = 'e2e4') {
    this.reply('bestmove ' + move)
  }
}

async function settle() {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

const engine = () => FakeWorker.all.at(-1)!
const target = (fen: string, moves: string[]): Target => ({ fen, moves })
const shape = (a: Analysis, fen: string) => a.linesOf(fen, 3)?.lines.map((l) => [l.depth, l.pv[0]])

beforeEach(() => {
  FakeWorker.all = []
  vi.stubGlobal('Worker', FakeWorker)
  vi.stubGlobal('WebAssembly', {})
  vi.stubGlobal('document', { baseURI: 'http://127.0.0.1/' })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.stubGlobal('localStorage', undefined)
})

describe('top lines', () => {
  it('searches the top three lines of exactly the watched position, from White’s point of view', async () => {
    const a = new Analysis()
    const release = a.watchLines(E4, 3)
    await settle()
    const w = engine()
    expect(w.searches).toEqual([{ fen: E4, multipv: 3, go: 'go depth 18' }])
    // Black to move: Black's +0.30 is White's −0.30.
    w.info(10, 1, 'cp 30', 'e7e5 g1f3 b8c6')
    w.info(10, 2, 'cp 20', 'c7c5 g1f3')
    w.info(10, 3, 'cp -5', 'e7e6 d2d4')
    await settle()
    expect(a.linesOf(E4, 3)!.lines).toEqual([
      { score: { cp: -30 }, depth: 10, pv: ['e7e5', 'g1f3', 'b8c6'] },
      { score: { cp: -20 }, depth: 10, pv: ['c7c5', 'g1f3'] },
      { score: { cp: 5 }, depth: 10, pv: ['e7e6', 'd2d4'] },
    ])
    expect(a.linesDone(a.linesOf(E4, 3)!)).toBe(false)
    // The best line is the position's evaluation: a bar on the same board starts no search.
    const bar = a.watch(E4)
    await settle()
    expect(engineView(a, E4)).toEqual({ kind: 'score', score: { cp: -30 }, depth: 10, target: 18, done: false })
    for (let d = 11; d <= 18; d++) {
      w.info(d, 1, 'mate 4', 'e7e5 g1f3')
      w.info(d, 2, 'cp 15', 'c7c5')
      w.info(d, 3, 'cp 0', 'e7e6')
    }
    w.finish('e7e5')
    await settle()
    expect(a.linesDone(a.linesOf(E4, 3)!)).toBe(true)
    expect(a.linesOf(E4, 3)!.lines[0].score).toEqual({ mate: -4 })
    expect(engineView(a, E4)).toEqual({ kind: 'score', score: { mate: -4 }, depth: 18, target: 18, done: true })
    expect(a.evalOf(E4)?.move).toBe('e7e5')
    expect(w.searches).toHaveLength(1)
    release()
    bar()
    await settle()
    expect(w.searches).toHaveLength(1)
  })

  it('never shows another position’s lines while moving on', async () => {
    const a = new Analysis()
    const first = a.watchLines(E4, 3)
    await settle()
    const w = engine()
    w.autoStop = false
    w.info(8, 1, 'cp 30', 'e7e5')
    await settle()
    first()
    const second = a.watchLines(D4, 3)
    // The first search is still stopping. Its late lines must reach neither position.
    w.info(9, 1, 'cp 99', 'e7e5')
    w.info(9, 2, 'cp 98', 'c7c5')
    await settle()
    expect(w.stops).toBe(1)
    expect(a.linesOf(D4, 3)).toBeUndefined()
    expect(a.linesOf(E4, 3)!.lines).toEqual([{ score: { cp: -30 }, depth: 8, pv: ['e7e5'] }])
    expect(engineView(a, D4)).toEqual({ kind: 'pending' })
    w.finish()
    await settle()
    expect(w.searches.map((s) => s.fen)).toEqual([E4, D4])
    w.info(1, 1, 'cp 10', 'd7d5')
    await settle()
    expect(a.linesOf(D4, 3)!.lines).toEqual([{ score: { cp: -10 }, depth: 1, pv: ['d7d5'] }])
    // The stopped search never counts as finished.
    expect(a.linesDone(a.linesOf(E4, 3)!)).toBe(false)
    second()
  })

  it('keeps a stopped search’s lines until the new one is as deep, without mixing the two', async () => {
    const a = new Analysis()
    let release = a.watchLines(E4, 3)
    await settle()
    const w = engine()
    w.info(12, 1, 'cp 30', 'e7e5')
    w.info(12, 2, 'cp 20', 'c7c5')
    w.info(12, 3, 'cp 10', 'e7e6')
    await settle()
    release()
    await settle()
    release = a.watchLines(E4, 3)
    await settle()
    expect(w.searches).toHaveLength(2)
    w.info(5, 1, 'cp 50', 'c7c5')
    w.info(5, 2, 'cp 40', 'e7e5')
    await settle()
    expect(shape(a, E4)).toEqual([[12, 'e7e5'], [12, 'c7c5'], [12, 'e7e6']])
    w.info(12, 1, 'cp 35', 'c7c5')
    await settle()
    // Only this search's lines now: no move twice, none from the stopped search.
    expect(shape(a, E4)).toEqual([[12, 'c7c5'], [5, 'e7e5']])
    release()
  })

  it('shows fewer lines when fewer moves are legal, and reuses finished lines', async () => {
    const a = new Analysis()
    let release = a.watchLines(ONE, 3)
    await settle()
    const w = engine()
    w.info(18, 1, 'cp 0', 'h1g2')
    w.finish('h1g2')
    await settle()
    expect(a.linesOf(ONE, 3)!.lines).toHaveLength(1)
    expect(a.linesDone(a.linesOf(ONE, 3)!)).toBe(true)
    release()
    release = a.watchLines(ONE, 3)
    await settle()
    expect(w.searches).toHaveLength(1)
    release()
  })

  it('searches deeper after a depth change and keeps the shallower lines meanwhile', async () => {
    const a = new Analysis()
    a.setDepth(14)
    const release = a.watchLines(E4, 3)
    await settle()
    const w = engine()
    w.info(14, 1, 'cp 20', 'e7e5')
    w.info(14, 2, 'cp 10', 'c7c5')
    w.finish('e7e5')
    await settle()
    a.setDepth(22)
    await settle()
    expect(w.searches.at(-1)).toEqual({ fen: E4, multipv: 3, go: 'go depth 22' })
    w.info(6, 1, 'cp 90', 'd7d5')
    await settle()
    expect(shape(a, E4)).toEqual([[14, 'e7e5'], [14, 'c7c5']])
    expect(engineView(a, E4)).toMatchObject({ score: { cp: -20 }, depth: 14, target: 22, done: false })
    release()
  })
})

describe('lines next to Reduce and the bars', () => {
  it('puts the branch point on screen first, then the lines, then bars and background targets', async () => {
    const a = new Analysis()
    const bar = a.watch(D4)
    const lines = a.watchLines(E4, 3)
    a.focus([target(START, ['e2e4', 'd2d4']), target(E4E5, ['g1f3'])])
    await settle()
    const w = engine()
    w.info(18, 1, 'cp 30', 'e2e4')
    w.info(18, 2, 'cp 25', 'd2d4')
    w.finish()
    await settle()
    w.info(18, 1, 'cp 35', 'g1f3')
    w.finish('g1f3')
    await settle()
    w.info(18, 1, 'cp 20', 'e7e5')
    w.finish('e7e5')
    await settle()
    w.info(18, 1, 'cp 10', 'd7d5')
    w.finish('d7d5')
    await settle()
    expect(w.searches.map((s) => [s.fen, s.multipv, s.go])).toEqual([
      [START, 2, 'go depth 18 searchmoves e2e4 d2d4'],
      [START, 1, 'go depth 18'],
      [E4, 3, 'go depth 18'],
      [D4, 1, 'go depth 18'],
      [E4E5, 1, 'go depth 18 searchmoves g1f3'],
    ])
    bar()
    lines()
  })

  it('keeps the lines running when move scores go off, then releases the engine once idle', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const a = new Analysis()
    a.focus([target(START, ['e2e4', 'd2d4'])])
    const release = a.watchLines(E4, 3)
    await settle()
    const w = engine()
    a.setEnabled(false)
    await settle()
    expect(w.terminated).toBe(false)
    expect(w.searches.at(-1)).toEqual({ fen: E4, multipv: 3, go: 'go depth 18' })
    a.focus([])
    release()
    await settle()
    // Nothing on screen: the search stops at once and the engine closes after a while.
    expect(w.stops).toBe(2)
    vi.advanceTimersByTime(29_000)
    expect(w.terminated).toBe(false)
    vi.advanceTimersByTime(1_000)
    expect(w.terminated).toBe(true)
    expect(a.status).toBe('off')
  })

  it('counts boards that show the same lines, and stops only after the last one', async () => {
    const a = new Analysis()
    const under = a.watchLines(E4, 3)
    const side = a.watchLines(E4, 3)
    await settle()
    const w = engine()
    under()
    await settle()
    expect(w.stops).toBe(0)
    side()
    side()
    await settle()
    expect(w.stops).toBe(1)
    expect(w.searches).toHaveLength(1)
  })

  it('reports a failed engine and starts the lines again after Try again', async () => {
    const a = new Analysis()
    const release = a.watchLines(E4, 3)
    await settle()
    engine().info(7, 1, 'cp 30', 'e7e5')
    await settle()
    engine().onerror?.()
    await settle()
    expect(a.status).toBe('failed')
    expect(engineView(a, E4)).toEqual({ kind: 'failed' })
    a.retry()
    await settle()
    expect(engine().searches).toEqual([{ fen: E4, multipv: 3, go: 'go depth 18' }])
    release()
  })
})

describe('line text', () => {
  it('numbers the moves from the position, Black first when Black is to move', () => {
    expect(lineMoves(MOVE3, ['g8f6', 'f1b5', 'f8c5'])).toBe('3…Nf6 4.Bb5 Bc5')
    expect(lineMoves(START, ['e2e4', 'e7e5', 'g1f3'])).toBe('1.e4 e5 2.Nf3')
  })

  it('shortens long lines and rejects a line whose first move is illegal here', () => {
    const pv = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5a4', 'g8f6', 'e1g1', 'f8e7', 'f1e1', 'b7b5']
    expect(lineMoves(START, pv)).toBe('1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 Nf6 5.O-O Be7 …')
    expect(lineMoves(START, ['e7e5'])).toBeNull()
    expect(lineMoves('not a fen', ['e2e4'])).toBeNull()
    // Promotions keep their piece.
    expect(lineMoves('8/P7/8/8/8/8/8/k6K w - - 0 1', ['a7a8q'])).toBe('1.a8=Q+')
  })
})

describe('the analysis area', () => {
  const html = (on: boolean, place: 'top' | 'side' | 'under' | 'only' = 'only') => {
    setEvaluation('analysis', on)
    return renderToStaticMarkup(createElement(EngineArea, { area: 'analysis', fen: E4, place }))
  }

  afterEach(() => setEvaluation('analysis', false))

  it('shows only the switch while off', () => {
    const off = html(false)
    expect(off).toContain('role="switch" aria-checked="false"')
    expect(off).toContain('Score and best lines')
    expect(off).not.toContain('engine-lines')
    expect(off).not.toContain('eval-readout')
    expect(renderToStaticMarkup(createElement(BoardEngine, { area: 'analysis', fen: E4 }))).toContain('data-place="only"')
    // At the top of a live panel (Study's question), the constantly changing score is never announced.
    expect(html(false, 'top')).toContain('data-place="top"')
    expect(html(true, 'top')).toContain('aria-live="off"')
  })

  it('shows the score and depth, then this position’s lines, while on', async () => {
    const release = analysis.watchLines(E4, 3)
    await settle()
    const w = engine()
    w.info(12, 1, 'cp 31', 'e7e5 g1f3 b8c6')
    w.info(12, 2, 'cp 18', 'c7c5 g1f3')
    w.info(12, 3, 'mate -5', 'g7g5 d1h5')
    await settle()
    const on = html(true, 'side')
    expect(on).toContain('data-place="side" data-on=""')
    expect(on).toMatch(/role="switch" aria-checked="true" aria-describedby="([^"]+)"[^]*class="eval-readout" id="\1" data-kind="score"/)
    expect(on).toContain('−0.31')
    expect(on).toContain('Depth 12/18')
    const items = on.split('<li>').slice(1)
    expect(items).toHaveLength(3)
    expect(items[0]).toContain('−0.31')
    expect(items[0]).toContain('1…e5 2.Nf3 Nc6')
    expect(items[1]).toContain('1…c5 2.Nf3')
    // Black, to move, is mated in 5 in the third line: White's view, like the bar.
    expect(items[2]).toContain('#5')
    expect(items[2]).toContain('1…g5 2.Qh5')
    release()
  })
})
