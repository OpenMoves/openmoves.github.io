// Talks UCI to Stockfish running in a Web Worker. One search at a time: a new search is
// only started once the engine has answered the previous one with `bestmove`.

import type { Color } from '../pgn/types'

/** Centipawns or mate-in-N; positive is good for the side named by the context. */
export type Score = { cp: number; mate?: undefined } | { mate: number; cp?: undefined }

export interface InfoLine {
  depth: number
  multipv: number
  /** From the point of view of the side to move in the searched position. */
  score: Score
  move: string
  pv: string[]
}

export interface SearchJob {
  fen: string
  /** Restrict the search to these moves (UCI), e.g. the candidates of a branch point. */
  moves?: string[]
  multipv: number
  depth: number
  onInfo(line: InfoLine): void
  /** `completed` is false when the search was stopped early. */
  onEnd(completed: boolean): void
}

export type EngineState = 'loading' | 'ready' | 'failed'

/** Parses `info … score cp 31 … pv c1g5 e7e6 …`; ignores bounds and lines without a PV. */
export function parseInfo(line: string): InfoLine | null {
  const t = line.trim().split(/\s+/)
  if (t[0] !== 'info') return null
  let depth = 0
  let multipv = 1
  let score: Score | null = null
  let pv: string[] = []
  for (let i = 1; i < t.length; i++) {
    switch (t[i]) {
      case 'depth':
        depth = Number(t[++i])
        break
      case 'multipv':
        multipv = Number(t[++i])
        break
      case 'score': {
        const kind = t[++i]
        const value = Number(t[++i])
        if (t[i + 1] === 'lowerbound' || t[i + 1] === 'upperbound') return null
        score = kind === 'mate' ? { mate: value } : { cp: value }
        break
      }
      case 'pv':
        pv = t.slice(i + 1)
        i = t.length
        break
    }
  }
  if (!score || !pv.length || !depth) return null
  return { depth, multipv, score, move: pv[0], pv }
}

/** Turns a side-to-move score into White's point of view. */
export function toWhite(score: Score, turn: Color): Score {
  if (turn === 'w') return score
  return score.mate !== undefined ? { mate: -score.mate } : { cp: -score.cp }
}

/** A UCI move (e2e4, e7e8q) as chess.js takes it. */
export function uciMove(uci: string): { from: string; to: string; promotion?: string } {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }
}

export class UciEngine {
  state: EngineState = 'loading'
  private readonly worker: Worker
  private job: SearchJob | null = null
  private stopping = false
  private readonly onState: (s: EngineState) => void
  private readonly loadTimer: ReturnType<typeof setTimeout>

  constructor(url: string, onState: (s: EngineState) => void) {
    this.onState = onState
    this.worker = new Worker(url)
    this.worker.onmessage = (e: MessageEvent) => {
      for (const line of String(e.data).split('\n')) this.onLine(line.trim())
    }
    this.worker.onerror = () => this.fail()
    this.loadTimer = setTimeout(() => this.state === 'loading' && this.fail(), 60_000)
    this.send('uci')
  }

  get busy(): boolean {
    return this.job !== null
  }

  start(job: SearchJob): void {
    if (this.state !== 'ready' || this.job) throw new Error('Engine is not idle')
    this.job = job
    this.stopping = false
    this.send(`setoption name MultiPV value ${job.multipv}`)
    this.send(`position fen ${job.fen}`)
    this.send(`go depth ${job.depth}${job.moves?.length ? ` searchmoves ${job.moves.join(' ')}` : ''}`)
  }

  /** Asks the running search to finish; its `onEnd(false)` follows. */
  stop(): void {
    if (this.job && !this.stopping) {
      this.stopping = true
      this.send('stop')
    }
  }

  terminate(): void {
    clearTimeout(this.loadTimer)
    this.worker.terminate()
    this.job = null
  }

  private send(cmd: string): void {
    this.worker.postMessage(cmd)
  }

  private fail(): void {
    if (this.state === 'failed') return
    this.state = 'failed'
    clearTimeout(this.loadTimer)
    this.worker.terminate()
    const job = this.job
    this.job = null
    // Report the failure first, so nobody tries to start a new search from onEnd.
    this.onState('failed')
    job?.onEnd(false)
  }

  private onLine(line: string): void {
    if (!line) return
    if (line === 'uciok') {
      this.send('setoption name Hash value 32')
      this.send('isready')
    } else if (line === 'readyok') {
      if (this.state === 'loading') {
        this.state = 'ready'
        clearTimeout(this.loadTimer)
        this.onState('ready')
      }
    } else if (line.startsWith('bestmove')) {
      const job = this.job
      const completed = !this.stopping
      this.job = null
      this.stopping = false
      job?.onEnd(completed)
    } else if (this.job && !this.stopping && line.startsWith('info ')) {
      const info = parseInfo(line)
      if (info) this.job.onInfo(info)
    }
  }
}
