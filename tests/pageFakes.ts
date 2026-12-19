// Stand-ins for Stockfish and Lichess on the browser test pages (tests/*.html): a scripted UCI
// worker, and a fetch that serves a list of games.

import { Chess } from 'chess.js'
import { check } from './pageKit'

/** A position without its move counters. */
export const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ')

export function fenAfter(sans: string[]) {
  const chess = new Chess()
  for (const san of sans) chess.move(san)
  return chess.fen()
}

export const after = (sans: string[]) => key(fenAfter(sans))

// ---- Stockfish -------------------------------------------------------------------------------

/** The app's side of a UCI worker. Every command is handled a moment later, as a real one is. */
export abstract class UciWorker {
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  protected fen = ''
  protected multipv = 1
  private closed = false
  postMessage(cmd: string) {
    setTimeout(() => this.handle(cmd), 2)
  }
  terminate() {
    this.closed = true
  }
  protected say(text: string) {
    if (!this.closed) this.onmessage?.({ data: text })
  }
  private handle(cmd: string) {
    if (cmd === 'uci') this.say('id name FakeFish 1\nuciok')
    else if (cmd === 'isready') this.say('readyok')
    else if (cmd.startsWith('setoption name MultiPV value ')) this.multipv = Number(cmd.split(' ').at(-1))
    else if (cmd.startsWith('position fen ')) this.fen = cmd.slice('position fen '.length)
    else if (cmd.startsWith('go ')) this.go(cmd)
    else if (cmd === 'stop') this.stop()
  }
  protected abstract go(cmd: string): void
  protected stop() {}
}

/** A score for the side to move: centipawns, or 'mate N'. */
export type Value = number | `mate ${number}` | `mate -${number}`
interface Search { fen: string; go: string; multipv: number }

const rank = (v: Value) => typeof v === 'number' ? v : Number(v.slice(5)) > 0 ? 1e6 - Number(v.slice(5)) : -1e6 - Number(v.slice(5))
const uciScore = (v: Value) => typeof v === 'number' ? 'cp ' + v : v

/** What FakeStockfish answers, and what it was asked. Searching any other position fails. */
export const engine = {
  /** By position: the score of each candidate move (0 if missing), and the best move. */
  scores: {} as Record<string, { moves: Record<string, Value>; best: [string, Value] }>,
  /** By position: whole lines, best first, for searches without candidate moves. */
  lines: {} as Record<string, [Value, string][]>,
  /** Positions in neither list score 0, with the first legal moves as best. */
  lenient: false,
  /** Searches wait for `release`. */
  hold: false,
  /** Like a real engine, a stopped search still prints its last lines before "bestmove". */
  lateOnStop: false,
  late: 0,
  /** Each "go" command with its position: "go depth 12 mpv3 @ …" when asked for three lines. */
  searches: [] as string[],
  workers: [] as FakeStockfish[],
  release() {
    engine.hold = false
    for (const w of engine.workers) w.answer()
  },
}

export class FakeStockfish extends UciWorker {
  private pending: Search | null = null
  constructor() {
    super()
    engine.workers.push(this)
  }
  protected go(cmd: string) {
    this.pending = { fen: this.fen, go: cmd, multipv: this.multipv }
    engine.searches.push(`${cmd}${this.multipv > 1 ? ' mpv' + this.multipv : ''} @ ${key(this.fen)}`)
    if (!engine.hold) this.answer()
  }
  protected stop() {
    const job = this.pending
    if (!job) return
    this.pending = null
    if (engine.lateOnStop) {
      engine.late++
      this.info(job)
    }
    this.say('bestmove 0000')
  }
  answer() {
    const job = this.pending
    if (!job) return
    this.pending = null
    this.say('bestmove ' + this.info(job))
  }
  /** Prints the search's lines; returns its best move. */
  private info(job: Search): string {
    const depth = Number(/depth (\d+)/.exec(job.go)![1])
    const entry = engine.scores[key(job.fen)]
    const searchmoves = /searchmoves (.*)$/.exec(job.go)?.[1].split(' ')
    let lines: [Value, string][] | undefined
    if (searchmoves) {
      check(entry || engine.lenient, 'Searched an unexpected position ' + job.fen)
      check(searchmoves.length === job.multipv, 'MultiPV does not match the candidate moves')
      lines = searchmoves.map((m): [Value, string] => [entry?.moves[m] ?? 0, m]).sort((a, b) => rank(b[0]) - rank(a[0]))
    } else {
      lines = engine.lines[key(job.fen)]
      if (!lines && entry) lines = [[entry.best[1], entry.best[0]]]
      if (!lines && engine.lenient) lines = new Chess(job.fen).moves({ verbose: true }).slice(0, 3).map((m) => [0, m.lan])
      check(lines?.length, 'Searched an unexpected position ' + job.fen)
    }
    lines.slice(0, job.multipv).forEach(([v, pv], i) =>
      this.say(`info depth ${depth} seldepth ${depth} multipv ${i + 1} score ${uciScore(v)} nodes 1 pv ${pv}`))
    return lines[0][1].split(' ')[0]
  }
}

// ---- Lichess ---------------------------------------------------------------------------------

/**
 * Serves `games` (id and moves) as the Lichess account "Fixture", White in each, a minute apart
 * from `start`. Calls `onDownload` for every request, and fails for any other site. Returns what
 * puts the page's own fetch back.
 */
export function serveLichess(games: [string, string][], start: number, onDownload: () => void) {
  const fetchBefore = window.fetch
  window.fetch = async (input, init) => {
    const { url } = new Request(input, init)
    // The app's own files, such as the board's sounds.
    if (new URL(url).origin === location.origin) return fetchBefore(input, init)
    onDownload()
    check(url.startsWith('https://lichess.org/api/games/user/fixture?'), 'Unexpected request ' + url)
    return new Response(games.map(([id, moves], i) => JSON.stringify({
      id, createdAt: start + i * 60_000, variant: 'standard', status: 'resign', moves,
      players: { white: { user: { name: 'Fixture' } }, black: { user: { name: 'Opponent' + (i + 1) } } },
    })).join('\n'))
  }
  return () => {
    window.fetch = fetchBefore
  }
}
