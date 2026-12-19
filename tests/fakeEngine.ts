// Stockfish for the analysis tests, with the positions they search. A test decides when each
// search reports and ends.
import { afterEach, beforeEach, vi } from 'vitest'
import type { Target } from '../src/engine/analysis'

export const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'
export const E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
export const E4E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2'
export const D4 = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1'

/** Speaks just enough UCI. */
export class FakeWorker {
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

export async function settle() {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}

/** The worker started last. */
export const engine = () => FakeWorker.all.at(-1)!
export const target = (fen: string, moves: string[]): Target => ({ fen, moves })

/** Gives each test of the file a page where Stockfish is a FakeWorker. */
export function useFakeEngine() {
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
}
