// Engine analysis. One shared engine and cache for the whole app.
//
// For each branch point the engine runs two searches: first only the candidate moves of
// the file (MultiPV, so each gets its own score), then an open search to find the
// engine's own favourite, which may not be in the file. The branch point on screen comes
// first; the next few are analysed in the background so "Next" usually shows scores at once.
//
// Evaluation bars watch the position their board shows. A watched position gets the same
// open search, which both share: after the branch point on screen, before the background
// ones. Nothing is searched for a board whose evaluation is switched off.
//
// Bulk scoring (Review's opponent deviations) gives its targets a depth of their own, apart from
// the depth chosen for Evaluation. It runs the open search first, and then searches only the
// moves that aren't Stockfish's choice, so a position where you played that move costs one
// search. Another set of moves in a position already scored at that depth (a move tried on the
// board, a game that added a move) starts from what was found there. Its results are kept apart
// from the evaluation bars'.
//
// An analysis board can also ask for Stockfish's top few lines (MultiPV) of the position it
// shows. That one search also gives the position's evaluation, so its bar needs no second
// search. Lines belong to exactly one position, and a new search never mixes its lines with
// those of a search that was stopped.

import { Chess } from 'chess.js'
import { useSyncExternalStore } from 'react'
import stockfishPackage from 'stockfish/package.json'
import type { Color } from '../pgn/types'
import { uciOf, type PNode } from '../repertoire'
import { writePreference } from '../storage/generation'
import { ENGINE_KEY as SETTINGS_KEY } from '../storage/registry'
import { moverValue } from './score'
import { toWhite, UciEngine, type Score } from './uci'

export type EngineStatus = 'off' | 'loading' | 'ready' | 'failed'

export interface MoveEval {
  uci: string
  /** White's point of view. */
  score: Score
  depth: number
}

export interface EngineChoice extends MoveEval {
  san: string
}

export interface PositionAnalysis {
  fen: string
  turn: Color
  moves: Map<string, MoveEval>
  movesDone: boolean
  best: EngineChoice | null
  bestDone: boolean
}

export interface Target {
  fen: string
  /** Candidate moves in UCI notation. */
  moves: string[]
  /** Bulk scoring at this depth instead of the chosen one: the open search first, then only
   * the moves that aren't Stockfish's choice. */
  depth?: number
}

/** The open search of one position, as far as it got. */
export interface PositionEval {
  fen: string
  /** White's point of view. Null until the first result. */
  score: Score | null
  /** Depth of `score`. */
  depth: number
  /** Stockfish's choice in UCI notation. */
  move: string | null
  /** Depth of the deepest search of this position that finished. */
  done: number
}

/** One of Stockfish's top lines in a position. */
export interface EngineLine {
  /** White's point of view. */
  score: Score
  depth: number
  /** Moves in UCI notation, starting with the line's first move. */
  pv: string[]
}

/** Stockfish's top lines of exactly one position, as far as the search got. */
export interface PositionLines {
  fen: string
  /** Lines asked for. Fewer come back when there are fewer legal moves. */
  count: number
  /** Best first. */
  lines: EngineLine[]
  /** Depth of the deepest search of these lines that finished. */
  done: number
}

export { uciOf }

export const DEPTHS = [14, 18, 22] as const
const DEFAULT_DEPTH = 18
/** Positions kept for evaluation bars. Each is a few numbers. */
const MAX_EVALS = 2000
/** Positions kept with their top lines. Each holds a few short move lists. */
const MAX_LINES = 300
/** An engine with nothing left to do is closed after this long, unless Reduce keeps it (see idle). */
const RELEASE_MS = 30_000

export function targetOf(p: PNode): Target {
  return { fen: p.fen, moves: p.moves.map(uciOf).filter((m): m is string => m !== null) }
}

function sanOf(fen: string, uci: string): string {
  try {
    return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san
  } catch {
    return uci
  }
}

function loadSettings(): { enabled: boolean; depth: number } {
  try {
    const s = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as { enabled?: boolean; depth?: number }
    return {
      enabled: s.enabled ?? true,
      depth: (DEPTHS as readonly number[]).includes(s.depth ?? 0) ? s.depth! : DEFAULT_DEPTH,
    }
  } catch {
    return { enabled: true, depth: DEFAULT_DEPTH }
  }
}

type Job =
  /** `entry`: the cache entry the scores go to. `target` holds only the moves to search. */
  | { kind: 'moves'; key: string; entry: string; target: Target; depth: number }
  /** Bulk scoring's open search, kept with its target's moves (see Target.depth). */
  | { kind: 'best'; key: string; entry: string; target: Target; depth: number }
  | { kind: 'eval'; key: string; fen: string }
  | { kind: 'lines'; key: string; fen: string; count: number }

const linesKey = (fen: string, count: number) => count + '|' + fen

function sameScore(a: Score, b: Score): boolean {
  return a.cp === b.cp && a.mate === b.mate
}

export class Analysis {
  status: EngineStatus = 'off'
  engineName = 'Stockfish'
  /** Move scores in Reduce. Evaluation bars don't depend on it. */
  enabled: boolean
  depth: number
  private engine: UciEngine | null = null
  private readonly cache = new Map<string, PositionAnalysis>()
  /** Bulk scoring's entries by depth and position, whatever moves each was asked about. */
  private readonly scored = new Map<string, PositionAnalysis[]>()
  private readonly evals = new Map<string, PositionEval>()
  /** Positions on screen with their evaluation switched on, in the order they were added. */
  private readonly watched = new Map<string, number>()
  private readonly lineCache = new Map<string, PositionLines>()
  /** Positions on screen with their top lines shown, like `watched`. */
  private readonly watchedLines = new Map<string, { fen: string; count: number; boards: number }>()
  private work: Target[] = []
  private running: string | null = null
  /** The position of the running move or evaluation search, and the depth it reached so far. */
  private live: { fen: string; depth: number } | null = null
  /** Reduce has graded moves with this engine, so it stays loaded while move scores are on, as before. */
  private graded = false
  private readonly listeners = new Set<() => void>()
  private version = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private releaseTimer: ReturnType<typeof setTimeout> | null = null

  constructor() {
    const s = loadSettings()
    this.enabled = s.enabled
    this.depth = s.depth
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  getVersion = () => this.version

  /** The position Stockfish is scoring right now and the depth its search reached, or null. */
  searching(): { fen: string; depth: number } | null {
    return this.running && this.live ? { ...this.live } : null
  }

  private reached(depth: number): void {
    if (this.live && depth > this.live.depth) this.live.depth = depth
  }

  get(t: Target): PositionAnalysis | undefined {
    const a = this.cache.get(this.key(t))
    if (a && !t.depth) this.syncBest(a)
    return a
  }

  /** The open search of exactly this position, finished or not. */
  evalOf(fen: string): PositionEval | undefined {
    return this.evals.get(fen)
  }

  /** True once the open search of this position reached the chosen depth. */
  evalDone(e: PositionEval): boolean {
    return Math.max(e.depth, e.done) >= this.depth
  }

  /** The top lines of exactly this position, finished or not. */
  linesOf(fen: string, count: number): PositionLines | undefined {
    return this.lineCache.get(linesKey(fen, count))
  }

  /** True once the search of these lines finished at the chosen depth. */
  linesDone(l: PositionLines): boolean {
    return l.done >= this.depth
  }

  /**
   * Searches the top `count` lines of a position while a board shows them. The same search
   * evaluates the position. Call the returned function when the board shows something else
   * or its analysis goes off.
   */
  watchLines(fen: string, count: number): () => void {
    const key = linesKey(fen, count)
    const entry = this.watchedLines.get(key)
    if (entry) entry.boards++
    else this.watchedLines.set(key, { fen, count, boards: 1 })
    this.cancelRelease()
    this.ensureEngine()
    this.pump()
    let active = true
    return () => {
      if (!active) return
      active = false
      const left = this.watchedLines.get(key)
      if (left && --left.boards <= 0) this.watchedLines.delete(key)
      this.pump()
      this.releaseWhenIdle()
    }
  }

  /** Positions to analyse, most urgent first. An empty list lets the engine rest. */
  focus(targets: Target[]): void {
    this.work = targets.filter((t) => t.moves.length > 0)
    if (this.enabled && this.work.length) this.ensureEngine()
    this.pump()
    this.releaseWhenIdle()
  }

  /**
   * Evaluates a position while a board shows it with its evaluation on. Call the
   * returned function when the board shows something else or the evaluation goes off.
   */
  watch(fen: string): () => void {
    this.watched.set(fen, (this.watched.get(fen) ?? 0) + 1)
    this.cancelRelease()
    this.ensureEngine()
    this.pump()
    let active = true
    return () => {
      if (!active) return
      active = false
      const left = (this.watched.get(fen) ?? 1) - 1
      if (left > 0) this.watched.set(fen, left)
      else this.watched.delete(fen)
      this.pump()
      this.releaseWhenIdle()
    }
  }

  setEnabled(on: boolean): void {
    this.enabled = on
    this.save()
    if (on) {
      if (this.status === 'failed') this.status = 'off'
      if (this.work.length || this.watched.size || this.watchedLines.size) this.ensureEngine()
      this.pump()
      this.releaseWhenIdle()
    } else if (this.watched.size || this.watchedLines.size) {
      // Evaluation bars still need the engine: only drop the move scores.
      this.pump()
    } else {
      this.close()
    }
    this.notify()
  }

  setDepth(depth: number): void {
    this.depth = depth
    this.save()
    this.pump()
    this.notify()
  }

  /** After a failure: try loading the engine again. */
  retry(): void {
    if (this.status !== 'failed') return
    this.status = 'off'
    this.ensureEngine()
    this.notify()
  }

  private key(t: Target): string {
    return `${t.depth ? 'score ' + t.depth : this.depth}|${t.fen}|${t.moves.join(' ')}`
  }

  private save(): void {
    const value = JSON.stringify({ enabled: this.enabled, depth: this.depth })
    void writePreference(() => localStorage.setItem(SETTINGS_KEY, value))
  }

  private notify(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.version++
    for (const fn of this.listeners) fn()
  }

  /** Engine output arrives many times a second; redraw at most ~10 times a second. */
  private notifySoon(): void {
    if (!this.timer) this.timer = setTimeout(() => this.notify(), 100)
  }

  private close(): void {
    this.cancelRelease()
    this.engine?.terminate()
    this.engine = null
    this.running = null
    this.status = 'off'
  }

  private cancelRelease(): void {
    if (this.releaseTimer) clearTimeout(this.releaseTimer)
    this.releaseTimer = null
  }

  /**
   * Nothing on screen needs the engine. Reduce keeps an engine it has graded moves
   * with while move scores are on, as before; one only evaluation bars used is not kept.
   */
  private idle(): boolean {
    return !this.watched.size && !this.watchedLines.size && !(this.enabled && (this.work.length > 0 || this.graded))
  }

  private releaseWhenIdle(): void {
    if (!this.engine || !this.idle()) return this.cancelRelease()
    if (this.releaseTimer) return
    this.releaseTimer = setTimeout(() => {
      this.releaseTimer = null
      if (!this.idle()) return
      this.close()
      this.notify()
    }, RELEASE_MS)
  }

  private ensureEngine(): void {
    if (this.engine || this.status === 'failed') return
    if (typeof Worker === 'undefined' || typeof WebAssembly === 'undefined') {
      this.status = 'failed'
      this.notify()
      return
    }
    this.status = 'loading'
    this.graded = false
    const url = new URL(`engine/stockfish-${stockfishPackage.version}.js`, document.baseURI).href
    const engine = new UciEngine(url, (state) => {
      if (this.engine !== engine) return
      if (state === 'ready') {
        this.status = 'ready'
        this.engineName = engine.name
      } else {
        this.status = 'failed'
        this.engine = null
        this.running = null
      }
      this.notify()
      this.pump()
    })
    this.engine = engine
    this.notify()
  }

  /** The open search of a branch point is the one its evaluation bar uses. */
  private syncBest(a: PositionAnalysis): void {
    const e = this.evals.get(a.fen)
    if (!e) return
    if (e.move && e.score && (!a.best || e.depth > a.best.depth ||
      (e.depth === a.best.depth && (e.move !== a.best.uci || !sameScore(e.score, a.best.score))))) {
      const san = a.best?.uci === e.move ? a.best.san : sanOf(a.fen, e.move)
      a.best = { uci: e.move, score: e.score, depth: e.depth, san }
    }
    if (this.evalDone(e)) a.bestDone = true
  }

  private evalJob(fen: string): Job | null {
    const e = this.evals.get(fen)
    return e && this.evalDone(e) ? null : { kind: 'eval', key: `eval|${this.depth}|${fen}`, fen }
  }

  private linesJob(fen: string, count: number): Job | null {
    const l = this.lineCache.get(linesKey(fen, count))
    return l && this.linesDone(l) ? null : { kind: 'lines', key: `lines|${this.depth}|${count}|${fen}`, fen, count }
  }

  private branchJob(target: Target): Job | null {
    const key = this.key(target)
    if (target.depth) return this.scoreJob(target, target.depth, key)
    const a = this.cache.get(key)
    if (!a || !a.movesDone) return { kind: 'moves', key: `moves|${key}`, entry: key, target, depth: this.depth }
    this.syncBest(a)
    return a.bestDone ? null : this.evalJob(target.fen)
  }

  /** Bulk scoring: Stockfish's choice first, then only the moves that aren't it or scored yet. */
  private scoreJob(target: Target, depth: number, key: string): Job | null {
    const a = this.cache.get(key) ?? this.seed(key, target)
    if (!a?.bestDone) return { kind: 'best', key: `best|${key}`, entry: key, target, depth }
    if (a.movesDone) return null
    const best = a.best
    const rest = target.moves.filter((m) => m !== best?.uci && (a.moves.get(m)?.depth ?? 0) < depth)
    if (rest.length) return { kind: 'moves', key: `moves|${key}`, entry: key, target: { fen: target.fen, moves: rest }, depth }
    if (best && target.moves.includes(best.uci) && !a.moves.has(best.uci))
      a.moves.set(best.uci, { uci: best.uci, score: best.score, depth: best.depth })
    a.movesDone = true
    this.notifySoon()
    return null
  }

  /** A new set of moves where bulk scoring already found Stockfish's choice at this depth: starts
   * from that and from the moves scored there. */
  private seed(key: string, target: Target): PositionAnalysis | undefined {
    const others = this.scored.get(key.slice(0, key.lastIndexOf('|')))
    if (!others?.some((o) => o.bestDone)) return undefined
    const a = this.entry(key, target.fen)
    for (const o of others) {
      if (o === a) continue
      if (o.bestDone && (!a.bestDone || (o.best?.depth ?? -1) > (a.best?.depth ?? -1))) {
        a.best = o.best
        a.bestDone = true
      }
      for (const m of target.moves) {
        const score = o.moves.get(m)
        if (score && score.depth > (a.moves.get(m)?.depth ?? -1)) a.moves.set(m, score)
      }
    }
    return a
  }

  /**
   * The branch point on screen, then the boards on screen, then the next branch points. A
   * board's top lines come before the bars: their search also evaluates the position, so a
   * bar showing the same position waits for it instead of starting a second search. Bulk
   * scoring (targets with a depth) is never on screen: all of it waits for the boards.
   */
  private nextJob(): Job | null {
    const work = this.enabled ? this.work : []
    const [first, ...rest] = work
    const now = first && !first.depth && this.branchJob(first)
    if (now) return now
    for (const { fen, count } of this.watchedLines.values()) {
      const job = this.linesJob(fen, count)
      if (job) return job
    }
    for (const fen of this.watched.keys()) {
      const job = this.evalJob(fen)
      if (job) return job
    }
    for (const target of first?.depth ? work : rest) {
      const job = this.branchJob(target)
      if (job) return job
    }
    return null
  }

  private pump(): void {
    const engine = this.engine
    if (!engine || this.status !== 'ready') return
    const job = this.nextJob()
    if (engine.busy) {
      if (!job || this.running !== job.key) engine.stop()
      return
    }
    if (job) this.start(engine, job)
  }

  private start(engine: UciEngine, job: Job): void {
    this.running = job.key
    this.live = job.kind === 'lines' ? null : { fen: job.kind === 'eval' ? job.fen : job.target.fen, depth: 0 }
    // Bulk scoring doesn't keep the engine loaded once its page is gone.
    if (job.kind === 'moves' && !job.entry.startsWith('score ')) this.graded = true
    try {
      if (job.kind === 'moves') this.searchMoves(engine, job.entry, job.target, job.depth)
      else if (job.kind === 'best') this.searchBest(engine, job.entry, job.target, job.depth)
      else if (job.kind === 'lines') this.searchLines(engine, job.fen, job.count)
      else this.searchPosition(engine, job.fen)
    } catch {
      this.running = null
    }
  }

  private entry(key: string, fen: string): PositionAnalysis {
    let entry = this.cache.get(key)
    if (!entry) {
      entry = {
        fen,
        turn: fen.split(' ')[1] === 'b' ? 'b' : 'w',
        moves: new Map(),
        movesDone: false,
        best: null,
        bestDone: false,
      }
      this.cache.set(key, entry)
      if (key.startsWith('score ')) {
        const position = key.slice(0, key.lastIndexOf('|'))
        this.scored.set(position, [...(this.scored.get(position) ?? []), entry])
      }
    }
    return entry
  }

  private searchMoves(engine: UciEngine, key: string, target: Target, depth: number): void {
    const a = this.entry(key, target.fen)
    engine.start({
      fen: target.fen,
      moves: target.moves,
      multipv: target.moves.length,
      depth,
      onInfo: (line) => {
        this.reached(line.depth)
        const score = toWhite(line.score, a.turn)
        const prev = a.moves.get(line.move)
        if (!prev || line.depth >= prev.depth) a.moves.set(line.move, { uci: line.move, score, depth: line.depth })
        this.notifySoon()
      },
      onEnd: (completed) => {
        this.running = null
        const reached = target.moves.every((m) => (a.moves.get(m)?.depth ?? 0) >= depth)
        if (completed || reached) a.movesDone = true
        this.notifySoon()
        this.pump()
      },
    })
  }

  /** Bulk scoring's open search. A candidate that is Stockfish's choice takes its score. */
  private searchBest(engine: UciEngine, key: string, target: Target, depth: number): void {
    const a = this.entry(key, target.fen)
    engine.start({
      fen: target.fen,
      multipv: 1,
      depth,
      onInfo: (line) => {
        if (line.multipv !== 1) return
        this.reached(line.depth)
        if (a.best && line.depth < a.best.depth) return
        const san = a.best?.uci === line.move ? a.best.san : sanOf(target.fen, line.move)
        a.best = { uci: line.move, score: toWhite(line.score, a.turn), depth: line.depth, san }
        this.notifySoon()
      },
      onEnd: (completed) => {
        this.running = null
        const best = a.best
        if (completed || (best && best.depth >= depth)) {
          a.bestDone = true
          if (best && target.moves.includes(best.uci)) a.moves.set(best.uci, { uci: best.uci, score: best.score, depth: best.depth })
          if (best && target.moves.every((m) => m === best.uci)) a.movesDone = true
        }
        this.notifySoon()
        this.pump()
      },
    })
  }

  private searchPosition(engine: UciEngine, fen: string): void {
    const depth = this.depth
    const turn: Color = fen.split(' ')[1] === 'b' ? 'b' : 'w'
    engine.start({
      fen,
      multipv: 1,
      depth,
      onInfo: (line) => {
        if (line.multipv !== 1) return
        this.reached(line.depth)
        const e = this.evalEntry(fen)
        if (line.depth < e.depth) return
        e.score = toWhite(line.score, turn)
        e.depth = line.depth
        e.move = line.move
        this.notifySoon()
      },
      onEnd: (completed) => {
        this.running = null
        if (completed) {
          const e = this.evalEntry(fen)
          e.done = Math.max(e.done, depth)
        }
        this.notifySoon()
        this.pump()
      },
    })
  }

  private searchLines(engine: UciEngine, fen: string, count: number): void {
    const depth = this.depth
    const turn: Color = fen.split(' ')[1] === 'b' ? 'b' : 'w'
    const entry = this.linesEntry(fen, count)
    // This search's own lines. A stopped search's lines (same position) stay on screen until
    // this one is at least as deep, and the two are never mixed.
    const fresh: EngineLine[] = []
    let shown = false
    engine.start({
      fen,
      multipv: count,
      depth,
      onInfo: (line) => {
        const i = line.multipv - 1
        if (i < 0 || i >= count) return
        fresh[i] = { score: toWhite(line.score, turn), depth: line.depth, pv: line.pv }
        if (!shown && fresh[0] && fresh[0].depth >= (entry.lines[0]?.depth ?? 0)) shown = true
        if (shown) entry.lines = fresh.filter((l): l is EngineLine => !!l)
        if (i === 0) {
          // The best line is the position's evaluation, for its bar.
          const e = this.evalEntry(fen)
          if (line.depth >= e.depth) {
            e.score = toWhite(line.score, turn)
            e.depth = line.depth
            e.move = line.move
          }
        }
        this.notifySoon()
      },
      onEnd: (completed) => {
        this.running = null
        if (completed) {
          entry.done = Math.max(entry.done, depth)
          const e = this.evalEntry(fen)
          if (e.score) e.done = Math.max(e.done, depth)
        }
        this.notifySoon()
        this.pump()
      },
    })
  }

  private linesEntry(fen: string, count: number): PositionLines {
    const key = linesKey(fen, count)
    let l = this.lineCache.get(key)
    if (!l) {
      l = { fen, count, lines: [], done: 0 }
      this.lineCache.set(key, l)
      if (this.lineCache.size > MAX_LINES) {
        for (const old of this.lineCache.keys()) {
          if (old !== key && !this.watchedLines.has(old)) {
            this.lineCache.delete(old)
            break
          }
        }
      }
    }
    return l
  }

  private evalEntry(fen: string): PositionEval {
    let e = this.evals.get(fen)
    if (!e) {
      e = { fen, score: null, depth: 0, move: null, done: 0 }
      this.evals.set(fen, e)
      if (this.evals.size > MAX_EVALS) {
        for (const old of this.evals.keys()) {
          if (old !== fen && !this.watched.has(old)) {
            this.evals.delete(old)
            break
          }
        }
      }
    }
    return e
  }
}

export const analysis = new Analysis()

/** The two searches can differ by a few centipawns; smaller gaps than this are noise. */
const CHOICE_MARGIN = 10

/**
 * Stockfish's favourite at a branch point, but only when the file doesn't have it and it
 * is clearly better than the file's best candidate.
 */
export function engineChoice(node: PNode): EngineChoice | null {
  const target = targetOf(node)
  const result = analysis.get(target)
  if (!result?.best || !result.movesDone || target.moves.includes(result.best.uci)) return null
  if (!result.bestDone && result.best.depth < 12) return null
  const scores = target.moves.map((m) => result.moves.get(m)).filter((e): e is MoveEval => !!e)
  if (!scores.length) return null
  const fileBest = Math.max(...scores.map((e) => moverValue(e.score, node.turn)))
  return moverValue(result.best.score, node.turn) >= fileBest + CHOICE_MARGIN ? result.best : null
}

/** Re-renders the component whenever engine output or settings change. */
export function useAnalysis(): Analysis {
  useSyncExternalStore(analysis.subscribe, analysis.getVersion)
  return analysis
}
