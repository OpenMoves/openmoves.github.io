import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Analysis, type Target } from '../src/engine/analysis'
import {
  engineView,
  evaluationOn,
  inspectPosition,
  setEvaluation,
  whiteShare,
  type EvalArea,
} from '../src/engine/evaluation'
import { BoardEvalLine, EvalBarView, EvalBoardFrame, EvalFrame, EvalLine, Readout } from '../src/ui/Evaluation'
import { OpeningPicker } from '../src/ui/BrowseOpenings'

vi.hoisted(() => vi.stubGlobal('localStorage', undefined))

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
const E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
const E4E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'
const D4 = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1'

/** Speaks just enough UCI. Tests decide when each search reports and ends. */
class FakeWorker {
  static all: FakeWorker[] = []
  onmessage: ((e: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  terminated = false
  /** Every `go`, with the position it searched. */
  searches: { fen: string; go: string }[] = []
  stops = 0
  /** Off: the test plays the lines still in flight, then bestmove, itself. */
  autoStop = true
  private fen = ''

  constructor(readonly url: string) {
    FakeWorker.all.push(this)
  }

  postMessage(cmd: string) {
    if (cmd === 'uci') this.reply('id name Fakefish 1', 'uciok')
    else if (cmd === 'isready') this.reply('readyok')
    else if (cmd.startsWith('position fen ')) this.fen = cmd.slice('position fen '.length)
    else if (cmd.startsWith('go ')) this.searches.push({ fen: this.fen, go: cmd })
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

  info(depth: number, score: string, pv: string, multipv = 1) {
    this.reply(`info depth ${depth} seldepth ${depth} multipv ${multipv} score ${score} nodes 10 pv ${pv}`)
  }

  finish(move = 'e2e4') {
    this.reply('bestmove ' + move)
  }
}

async function settle() {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

function engine() {
  return FakeWorker.all.at(-1)!
}

/** Plays out the search the engine is running: a few depths, then bestmove. */
async function complete(depth: number, score: string, pv: string) {
  const w = engine()
  for (let d = 1; d <= depth; d++) w.info(d, score, pv)
  w.finish(pv.split(' ')[0])
  await settle()
}

const target = (fen: string, moves: string[]): Target => ({ fen, moves })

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

describe('evaluation bar scale', () => {
  it('follows Lichess’s winning chances, with mates at the ends', () => {
    expect(whiteShare({ cp: 0 })).toBe(50)
    expect(whiteShare({ cp: 100 })).toBeCloseTo(59.1, 1)
    expect(whiteShare({ cp: -100 })).toBeCloseTo(40.9, 1)
    expect(whiteShare({ cp: 5000 })).toBe(whiteShare({ cp: 1000 }))
    expect(whiteShare({ cp: -5000 })).toBe(whiteShare({ cp: -1000 }))
    expect(whiteShare({ cp: 1000 })).toBeLessThan(100)
    expect(whiteShare({ mate: 3 })).toBe(100)
    expect(whiteShare({ mate: -2 })).toBe(0)
  })
})

describe('finished and unreadable positions', () => {
  it('knows checkmate for either side, stalemate and dead positions without an engine', () => {
    expect(inspectPosition('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3')).toMatchObject({
      kind: 'over', result: '0–1', reason: 'Checkmate', share: 0,
    })
    expect(inspectPosition('r1bqkb1r/pppp1Qpp/2n2n2/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4')).toMatchObject({
      kind: 'over', result: '1–0', reason: 'Checkmate', share: 100,
    })
    expect(inspectPosition('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')).toMatchObject({ result: '½–½', reason: 'Stalemate', share: 50 })
    expect(inspectPosition('8/8/8/4k3/8/8/8/4K3 w - - 0 1')).toMatchObject({ result: '½–½', reason: 'Insufficient material' })
    expect(inspectPosition(START)).toEqual({ kind: 'play' })
    expect(inspectPosition('not a position')).toEqual({ kind: 'invalid' })
  })
})

describe('switches', () => {
  it('start off, stay separate per area, and are never saved', () => {
    const writes: string[] = []
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: (key: string) => writes.push(key),
      removeItem: (key: string) => writes.push(key),
    })
    const areas: EvalArea[] = ['practice', 'quiz', 'drill', 'analysis', 'reduce', 'openings']
    expect(areas.map(evaluationOn)).toEqual([false, false, false, false, false, false])
    setEvaluation('analysis', true)
    expect(areas.map(evaluationOn)).toEqual([false, false, false, true, false, false])
    setEvaluation('analysis', false)
    // The Practice quiz is a test like Study: its switch is its own.
    setEvaluation('quiz', true)
    expect(areas.map(evaluationOn)).toEqual([false, true, false, false, false, false])
    setEvaluation('quiz', false)
    expect(areas.map(evaluationOn)).toEqual([false, false, false, false, false, false])
    expect(writes).toEqual([])
  })

  it('renders only the switch while off, and the bar and score when on, without remounting the board', () => {
    const board = createElement('svg', { className: 'board', 'data-board': 'kept' })
    const render = () =>
      renderToStaticMarkup(
        createElement('div', null,
          createElement(EvalFrame, { area: 'drill', fen: START, orientation: 'b', children: board }),
          createElement(EvalLine, { area: 'drill', fen: START })),
      )
    const off = render()
    expect(off).toContain('role="switch" aria-checked="false"')
    expect(off).toContain('Evaluation')
    expect(off).not.toContain('eval-bar')
    expect(off).not.toContain('eval-readout')
    setEvaluation('drill', true)
    try {
      const on = render()
      expect(on).toContain('role="switch" aria-checked="true"')
      expect(on).toContain('class="eval-bar" data-orientation="black"')
      expect(on).toContain('class="eval-readout"')
      // Same wrapper either way, so React keeps the board element. The frame makes room
      // for the bar only while it shows.
      expect(off).toContain('<div class="eval-frame"><div class="eval-board"><svg class="board" data-board="kept">')
      expect(on).toMatch(/^<div><div class="eval-frame" data-bar=""><div class="eval-bar"[^]*?<\/div><\/div><div class="eval-board"><svg class="board" data-board="kept">/)
    } finally {
      setEvaluation('drill', false)
    }
  })

  it('draws White’s share from White’s side for either orientation', () => {
    const bar = (orientation: 'w' | 'b', view: Parameters<typeof EvalBarView>[0]['view']) =>
      renderToStaticMarkup(createElement(EvalBarView, { view, orientation }))
    const plus = { kind: 'score', score: { cp: 100 }, depth: 18, target: 18, done: true } as const
    expect(bar('w', plus)).toContain('data-orientation="white"')
    expect(bar('w', plus)).toContain('--white:0.5910')
    expect(bar('b', plus)).toContain('data-orientation="black"')
    expect(bar('b', plus)).toContain('--white:0.5910')
    expect(bar('w', { kind: 'score', score: { mate: -1 }, depth: 9, target: 18, done: false })).toContain('--white:0.0000')
    expect(bar('w', { kind: 'over', result: '1–0', reason: 'Checkmate', share: 100 })).toContain('--white:1.0000')
    for (const kind of ['pending', 'loading', 'failed', 'none'] as const) {
      const html = bar('w', { kind })
      expect(html).toContain('--white:0.5000')
      expect(html).toContain('data-pending=""')
    }
  })

  it('reads out scores, progress, results and failures', () => {
    const text = (view: Parameters<typeof Readout>[0]['view']) =>
      renderToStaticMarkup(createElement(Readout, { view })).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
    expect(text({ kind: 'score', score: { cp: 31 }, depth: 18, target: 18, done: true })).toBe('+0.31 Depth 18')
    expect(text({ kind: 'score', score: { cp: -120 }, depth: 9, target: 22, done: false })).toBe('−1.20 Depth 9/22')
    expect(text({ kind: 'score', score: { mate: 3 }, depth: 12, target: 18, done: false })).toBe('#3 Depth 12/18')
    expect(text({ kind: 'score', score: { mate: -2 }, depth: 18, target: 18, done: true })).toBe('#−2 Depth 18')
    expect(text({ kind: 'over', result: '0–1', reason: 'Checkmate', share: 0 })).toBe('0–1 Checkmate')
    expect(text({ kind: 'loading' })).toBe('Loading Stockfish…')
    expect(text({ kind: 'pending' })).toBe('Analyzing…')
    expect(text({ kind: 'failed' })).toBe('Stockfish is unavailable. Try again')
    expect(text({ kind: 'none' })).toBe('No evaluation')
  })
})

describe('opening previews', () => {
  it('give every preview its own named switch, off, with no bar, score or engine until it is used', () => {
    const areas: EvalArea[] = ['practice', 'quiz', 'drill', 'analysis', 'reduce', 'openings']
    for (const color of ['w', 'b'] as const) {
      const html = renderToStaticMarkup(
        createElement(OpeningPicker, { color, search: '', onSearch() {}, onImport() {} }),
      )
      const items = html.split('<li').slice(1).filter((li) => li.includes('opening-preview'))
      expect(items.length).toBeGreaterThan(5)
      const labels = items.map((li) => /role="switch" aria-checked="false" aria-label="([^"]+)"/.exec(li)?.[1])
      // One switch per preview, inside the item, named after its study and moves.
      expect(labels.every((label) => label?.startsWith('Evaluation of '))).toBe(true)
      expect(new Set(labels).size).toBe(items.length)
      expect(items.every((li) => li.split('role="switch"').length === 2)).toBe(true)
      expect(html).not.toMatch(/eval-bar|eval-readout|data-bar/)
    }
    expect(areas.map(evaluationOn)).toEqual([false, false, false, false, false, false])
    expect(FakeWorker.all).toEqual([])
  })

  it('frame a preview with a thin bar only while its own switch is on, keeping the board element', () => {
    const board = createElement('svg', { className: 'board', 'data-board': 'kept' })
    const frame = (on: boolean) =>
      renderToStaticMarkup(createElement(EvalBoardFrame, { on, fen: START, orientation: 'b', compact: true, children: board }))
    expect(frame(false)).toBe(
      '<div class="eval-frame" data-compact=""><div class="eval-board"><svg class="board" data-board="kept"></svg></div></div>',
    )
    expect(frame(true)).toMatch(
      /^<div class="eval-frame" data-bar="" data-compact=""><div class="eval-bar" data-orientation="black"[^]*?<\/div><\/div><div class="eval-board"><svg class="board" data-board="kept"><\/svg><\/div><\/div>$/,
    )
    const line = (on: boolean) =>
      renderToStaticMarkup(createElement(BoardEvalLine, { on, onToggle() {}, fen: START, label: 'Evaluation of Test after 1.e4' }))
    expect(line(false)).toContain('role="switch" aria-checked="false" aria-label="Evaluation of Test after 1.e4"')
    expect(line(false)).not.toContain('eval-readout')
    expect(line(true)).toMatch(/aria-checked="true" aria-label="Evaluation of Test after 1.e4" aria-describedby="([^"]+)"[^]*class="eval-readout" id="\1"/)
    expect(FakeWorker.all).toEqual([])
  })
})

describe('position evaluation', () => {
  it('searches exactly the watched position, from White’s point of view', async () => {
    const a = new Analysis()
    expect(engineView(a, E4)).toEqual({ kind: 'loading' })
    const release = a.watch(E4)
    expect(a.status).toBe('loading')
    await settle()
    expect(a.status).toBe('ready')
    expect(engine().searches).toEqual([{ fen: E4, go: 'go depth 18' }])
    // Black to move and Black is better by 0.40: White's view is −0.40.
    engine().info(5, 'cp 40', 'c7c5 g1f3')
    await settle()
    expect(engineView(a, E4)).toEqual({ kind: 'score', score: { cp: -40 }, depth: 5, target: 18, done: false })
    await complete(18, 'cp 25', 'e7e5 g1f3')
    expect(engineView(a, E4)).toEqual({ kind: 'score', score: { cp: -25 }, depth: 18, target: 18, done: true })
    expect(a.evalOf(E4)?.move).toBe('e7e5')
    release()
    expect(engine().searches).toHaveLength(1)
  })

  it('never shows the previous position while moving on', async () => {
    const a = new Analysis()
    const first = a.watch(E4)
    await settle()
    const w = engine()
    w.autoStop = false
    w.info(8, 'cp 30', 'e7e5')
    await settle()
    first()
    const second = a.watch(D4)
    // The first search is still stopping. Its late lines must not reach either position.
    expect(engineView(a, D4)).toEqual({ kind: 'pending' })
    w.info(9, 'cp 99', 'e7e5')
    await settle()
    expect(w.searches.map((s) => s.fen)).toEqual([E4])
    w.finish()
    await settle()
    expect(a.evalOf(D4)).toBeUndefined()
    expect(a.evalOf(E4)).toMatchObject({ depth: 8, score: { cp: -30 } })
    expect(w.searches.map((s) => s.fen)).toEqual([E4, D4])
    engine().info(3, 'mate 2', 'd7d5')
    await settle()
    expect(engineView(a, D4)).toMatchObject({ kind: 'score', score: { mate: -2 } })
    expect(engineView(a, E4)).toMatchObject({ kind: 'score', score: { cp: -30 }, done: false })
    second()
  })

  it('skips positions passed over quickly and stops searches nobody watches', async () => {
    const a = new Analysis()
    const one = a.watch(START)
    await settle()
    one()
    const two = a.watch(E4)
    two()
    const three = a.watch(E4E5)
    await settle()
    expect(engine().stops).toBe(1)
    expect(engine().searches.map((s) => s.fen)).toEqual([START, E4E5])
    three()
    await settle()
    expect(engine().stops).toBe(2)
    expect(engine().searches).toHaveLength(2)
  })

  it('counts boards that show the same position', async () => {
    const a = new Analysis()
    const left = a.watch(E4)
    const right = a.watch(E4)
    await settle()
    left()
    await settle()
    expect(engine().stops).toBe(0)
    right()
    right()
    await settle()
    expect(engine().stops).toBe(1)
  })

  it('reuses finished results when a board comes back to a position', async () => {
    const a = new Analysis()
    const one = a.watch(E4)
    await settle()
    await complete(18, 'cp 20', 'e7e5')
    one()
    const two = a.watch(D4)
    await settle()
    await complete(18, 'cp 10', 'd7d5')
    two()
    const back = a.watch(E4)
    await settle()
    expect(engineView(a, E4)).toMatchObject({ kind: 'score', depth: 18, done: true })
    expect(engine().searches).toHaveLength(2)
    back()
  })

  it('searches deeper after a depth change and keeps the deeper result meanwhile', async () => {
    const a = new Analysis()
    a.setDepth(14)
    const release = a.watch(E4)
    await settle()
    await complete(14, 'cp 20', 'e7e5')
    a.setDepth(22)
    await settle()
    expect(engine().searches.at(-1)).toEqual({ fen: E4, go: 'go depth 22' })
    engine().info(6, 'cp 90', 'c7c5')
    await settle()
    expect(engineView(a, E4)).toMatchObject({ score: { cp: -20 }, depth: 14, target: 22, done: false })
    engine().info(15, 'cp 15', 'c7c5')
    await settle()
    expect(engineView(a, E4)).toMatchObject({ score: { cp: -15 }, depth: 15 })
    release()
  })

  it('stops a deeper search when a lower depth is chosen and keeps what it reached', async () => {
    const a = new Analysis()
    a.setDepth(22)
    const release = a.watch(E4)
    await settle()
    engine().info(16, 'cp 30', 'e7e5')
    await settle()
    expect(engineView(a, E4)).toMatchObject({ depth: 16, target: 22, done: false })
    a.setDepth(14)
    await settle()
    expect(engine().stops).toBe(1)
    expect(engineView(a, E4)).toMatchObject({ score: { cp: -30 }, depth: 16, target: 14, done: true })
    expect(engine().searches).toHaveLength(1)
    release()
  })

  it('passes the full FEN and keeps positions apart by side to move, castling and en passant', async () => {
    // The same pieces after 1.e4 Nf6 2.e5 d5, with one FEN field changed at a time.
    const passant = 'rnbqkb1r/ppp1pppp/5n2/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6 0 3'
    const variants: [string, string, string, number][] = [
      [passant, 'cp 60', 'e5d6', 60],
      [passant.replace(' d6 ', ' - '), 'cp 10', 'd2d4', 10],
      [passant.replace(' KQkq ', ' - '), 'cp -20', 'e5d6', -20],
      // Black to move: Black's +0.50 is −0.50 from White's point of view.
      [passant.replace(' w KQkq d6 ', ' b KQkq - '), 'cp 50', 'c8f5', -50],
    ]
    const a = new Analysis()
    for (const [fen, score, pv] of variants) {
      const release = a.watch(fen)
      await settle()
      expect(engine().searches.at(-1)).toEqual({ fen, go: 'go depth 18' })
      await complete(18, score, pv)
      release()
    }
    expect(engine().searches.map((s) => s.fen)).toEqual(variants.map(([fen]) => fen))
    for (const [fen, , pv, cp] of variants) {
      expect(engineView(a, fen)).toMatchObject({ kind: 'score', score: { cp }, done: true })
      expect(a.evalOf(fen)?.move).toBe(pv)
    }
  })

  it('starts nothing for a board switched off while Stockfish was loading', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const a = new Analysis()
    const release = a.watch(E4)
    expect(a.status).toBe('loading')
    release()
    await settle()
    expect(a.status).toBe('ready')
    expect(engine().searches).toEqual([])
  })

  it('evaluates boards showing different positions together, in the order they appeared', async () => {
    const a = new Analysis()
    const left = a.watch(E4)
    const right = a.watch(D4)
    await settle()
    expect(engine().searches.map((s) => s.fen)).toEqual([E4])
    await complete(18, 'cp 20', 'e7e5')
    expect(engine().searches.map((s) => s.fen)).toEqual([E4, D4])
    // The first board moving away leaves the second board's search running.
    left()
    await settle()
    expect(engine().stops).toBe(0)
    await complete(18, 'cp 10', 'd7d5')
    expect(engineView(a, E4)).toMatchObject({ score: { cp: -20 }, done: true })
    expect(engineView(a, D4)).toMatchObject({ score: { cp: -10 }, done: true })
    right()
  })
})

describe('evaluation next to Reduce’s move scores', () => {
  it('scores the moves first, then shares one open search between the bar and Reduce', async () => {
    const a = new Analysis()
    const branch = target(START, ['e2e4', 'd2d4'])
    a.focus([branch])
    const release = a.watch(START)
    await settle()
    const w = engine()
    expect(w.searches).toEqual([{ fen: START, go: 'go depth 18 searchmoves e2e4 d2d4' }])
    for (let d = 1; d <= 18; d++) {
      w.info(d, 'cp 30', 'e2e4 e7e5', 1)
      w.info(d, 'cp 25', 'd2d4 d7d5', 2)
    }
    w.finish()
    await settle()
    expect(a.get(branch)?.movesDone).toBe(true)
    expect(w.searches.at(-1)).toEqual({ fen: START, go: 'go depth 18' })
    await complete(18, 'cp 35', 'g1f3 d7d5')
    const result = a.get(branch)!
    expect(result.bestDone).toBe(true)
    expect(result.best).toEqual({ uci: 'g1f3', score: { cp: 35 }, depth: 18, san: 'Nf3' })
    expect(engineView(a, START)).toMatchObject({ kind: 'score', score: { cp: 35 }, done: true })
    // Nothing is searched twice.
    expect(w.searches).toHaveLength(2)
    release()
  })

  it('evaluates boards before the next branch points in the background', async () => {
    const a = new Analysis()
    a.focus([target(START, ['e2e4']), target(E4, ['e7e5'])])
    const release = a.watch(D4)
    await settle()
    const w = engine()
    await complete(18, 'cp 30', 'e2e4')
    await complete(18, 'cp 30', 'e2e4')
    await complete(18, 'cp 5', 'd7d5')
    await complete(18, 'cp -30', 'e7e5')
    await complete(18, 'cp -30', 'e7e5')
    expect(w.searches.map((s) => [s.fen, s.go])).toEqual([
      [START, 'go depth 18 searchmoves e2e4'],
      [START, 'go depth 18'],
      [D4, 'go depth 18'],
      [E4, 'go depth 18 searchmoves e7e5'],
      [E4, 'go depth 18'],
    ])
    release()
  })

  it('lets a finished evaluation stand in for Reduce’s open search', async () => {
    const a = new Analysis()
    const release = a.watch(E4)
    await settle()
    await complete(18, 'cp 40', 'c7c5 g1f3')
    const branch = target(E4, ['e7e5', 'c7c5'])
    a.focus([branch])
    await settle()
    await complete(18, 'cp 40', 'c7c5')
    expect(engine().searches.map((s) => s.go)).toEqual(['go depth 18', 'go depth 18 searchmoves e7e5 c7c5'])
    expect(a.get(branch)).toMatchObject({ movesDone: true, bestDone: true, best: { uci: 'c7c5', san: 'c5', score: { cp: -40 } } })
    release()
  })

  it('keeps the bar running when move scores go off, then releases the engine once idle', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const a = new Analysis()
    a.focus([target(START, ['e2e4', 'd2d4'])])
    const release = a.watch(E4)
    await settle()
    const w = engine()
    expect(w.searches[0].go).toContain('searchmoves')
    a.setEnabled(false)
    await settle()
    expect(w.terminated).toBe(false)
    expect(w.stops).toBe(1)
    expect(w.searches.at(-1)).toEqual({ fen: E4, go: 'go depth 18' })
    release()
    await settle()
    vi.advanceTimersByTime(29_000)
    expect(w.terminated).toBe(false)
    // Coming back in time keeps the same engine.
    const again = a.watch(E4)
    vi.advanceTimersByTime(5_000)
    again()
    await settle()
    vi.advanceTimersByTime(30_000)
    expect(w.terminated).toBe(true)
    expect(a.status).toBe('off')
  })

  it('keeps an engine Reduce graded moves with, as before, but not one only bars used', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const a = new Analysis()
    expect(a.enabled).toBe(true)
    // Bars only (Practice, Games): released after the last one, even with move scores on.
    const bar = a.watch(E4)
    await settle()
    const barsOnly = engine()
    bar()
    vi.advanceTimersByTime(29_000)
    expect(barsOnly.terminated).toBe(false)
    vi.advanceTimersByTime(1_000)
    expect(barsOnly.terminated).toBe(true)
    expect(a.status).toBe('off')
    // A bar's engine that Reduce then grades moves with stays loaded after leaving Reduce.
    const again = a.watch(E4)
    await settle()
    a.focus([target(START, ['e2e4', 'd2d4'])])
    await settle()
    const shared = engine()
    expect(shared).not.toBe(barsOnly)
    expect(shared.searches.at(-1)?.go).toContain('searchmoves')
    a.focus([])
    again()
    await settle()
    vi.advanceTimersByTime(120_000)
    expect(shared.terminated).toBe(false)
    expect(a.status).toBe('ready')
  })

  it('cancels a pending release when Reduce needs the engine again', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const a = new Analysis()
    const bar = a.watch(E4)
    await settle()
    const w = engine()
    bar()
    vi.advanceTimersByTime(20_000)
    a.focus([target(START, ['e2e4'])])
    await settle()
    vi.advanceTimersByTime(60_000)
    expect(w.terminated).toBe(false)
    expect(w.searches.at(-1)).toEqual({ fen: START, go: 'go depth 18 searchmoves e2e4' })
  })

  it('switching move scores off without a bar still closes the engine at once', async () => {
    const a = new Analysis()
    a.focus([target(START, ['e2e4'])])
    await settle()
    const w = engine()
    a.setEnabled(false)
    expect(w.terminated).toBe(true)
    expect(a.status).toBe('off')
  })
})

describe('engine problems', () => {
  it('reports a missing engine and recovers after Try again', async () => {
    vi.stubGlobal('Worker', undefined)
    const a = new Analysis()
    const release = a.watch(E4)
    expect(a.status).toBe('failed')
    expect(engineView(a, E4)).toEqual({ kind: 'failed' })
    vi.stubGlobal('Worker', FakeWorker)
    a.retry()
    expect(a.status).toBe('loading')
    await settle()
    expect(engine().searches).toEqual([{ fen: E4, go: 'go depth 18' }])
    release()
  })

  it('hides a half-finished score when the engine stops working', async () => {
    const a = new Analysis()
    const release = a.watch(E4)
    await settle()
    engine().info(7, 'cp 30', 'e7e5')
    await settle()
    engine().onerror?.()
    await settle()
    expect(a.status).toBe('failed')
    expect(engineView(a, E4)).toEqual({ kind: 'failed' })
    release()
  })
})
