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
// Where several searches are on screen (Reduce's moves and its best lines), they take turns: a
// quick one first, so each soon shows something, then one at the chosen depth. Without a depth
// limit a board's search goes on until the board shows something else, or its turns get deeper
// and deeper.
//
// Bulk scoring (Review's opponent deviations) gives its targets a depth of their own, apart from
// the depth chosen for Evaluation. It runs the open search first, and then searches only the
// moves that aren't Stockfish's choice, so a position where you played that move costs one
// search. Another set of moves in a position already scored at that depth (a move tried on the
// board, a game that added a move) starts from what was found there. Its results are kept apart
// from the evaluation bars', and saved in the app's store (keepScores), so a later visit starts
// from them instead of scoring the same positions again.
//
// An analysis board can also ask for Stockfish's top few lines (MultiPV) of the position it
// shows. That one search also gives the position's evaluation, so its bar needs no second
// search. Lines belong to exactly one position, and a new search never mixes its lines with
// those of a search that was stopped.

import { Chess } from 'chess.js'
import { useSyncExternalStore } from 'react'
import stockfishPackage from 'stockfish/package.json'
import { turnOf, type Color } from '../pgn/types'
import { positionKey, uciOf, type PNode } from '../repertoire'
import { readLocal, writeLocal } from '../storage/generation'
import { ENGINE_KEY as SETTINGS_KEY, SCORES_KEY } from '../storage/registry'
import { moverValue } from './score'
import { toWhite, uciMove, UciEngine, type InfoLine, type Score } from './uci'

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
  /** Depth of the deepest search of these moves that finished. */
  searched: number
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

/** Stockfish's own maximum: in practice it goes on until it is stopped. */
export const UNLIMITED = 245
export const DEPTHS = [14, 18, 22, UNLIMITED] as const
const DEFAULT_DEPTH = 18
/** Depth of the first turn of searches that share the screen. */
const QUICK_DEPTH = 10
/** Their later turns without a depth limit. */
const DEEPER = Array.from({ length: (UNLIMITED - DEFAULT_DEPTH) / 2 }, (_, i) => DEFAULT_DEPTH + 2 * i).concat(UNLIMITED)
/** Positions kept for evaluation bars. Each is a few numbers. */
const MAX_EVALS = 2000
/** Positions kept with their top lines. Each holds a few short move lists. */
const MAX_LINES = 300
/** An engine with nothing left to do is closed after this long. */
const RELEASE_MS = 30_000

export function targetOf(p: PNode): Target {
  return { fen: p.fen, moves: p.moves.map(uciOf).filter((m): m is string => m !== null) }
}

function sanOf(fen: string, uci: string): string {
  try {
    return new Chess(fen).move(uciMove(uci)).san
  } catch {
    return uci
  }
}

function loadDepth(): number {
  try {
    const { depth } = JSON.parse(readLocal(SETTINGS_KEY) ?? '{}') as { depth?: number }
    return DEPTHS.find((d) => d === depth) ?? DEFAULT_DEPTH
  } catch {
    return DEFAULT_DEPTH
  }
}

type Job =
  /** `entry`: the cache entry the scores go to. `target` holds only the moves to search. */
  | { kind: 'moves'; key: string; entry: string; target: Target; depth: number }
  /** Bulk scoring's open search, kept with its target's moves (see Target.depth). */
  | { kind: 'best'; key: string; entry: string; target: Target; depth: number }
  | { kind: 'eval'; key: string; fen: string; depth: number }
  | { kind: 'lines'; key: string; fen: string; count: number; depth: number }

const linesKey = (fen: string, count: number) => count + '|' + fen

/** Where bulk scoring's results are kept between visits: the app's store. */
export interface ScoreStore {
  /** False when it only lasts as long as the tab: nothing is kept then. */
  readonly persistent: boolean
  get<T>(key: string): Promise<T | undefined>
  put(entries: Record<string, unknown>): Promise<void>
}

/** Bulk scoring's results in one position at one depth, as kept. White's point of view. */
export interface SavedPosition {
  best: { uci: string; san: string; score: Score; depth: number }
  /** Moves scored at that depth or deeper. */
  moves: Record<string, { score: Score; depth: number }>
  /** When last scored (ms since 1970). Beyond SAVED_LIMIT, the oldest go. */
  at: number
}

export interface SavedScores {
  /** The Stockfish build that scored them. Scores from another one are not used. */
  engine: string
  /** By depth and position without move counters (savedId). */
  positions: Record<string, SavedPosition>
}

/** Positions kept between visits: the most recently scored. */
export const SAVED_LIMIT = 5000
/** New results are written this long after the first of them, and when the page is hidden. */
export const SAVE_DELAY = 2000
const ENGINE_VERSION = stockfishPackage.version
const savedId = (depth: number, fen: string) => depth + '|' + positionKey(fen)

const validScore = (s: unknown): s is Score => !!s && typeof s === 'object' &&
  (Number.isFinite((s as Score).cp) !== Number.isFinite((s as Score).mate))

function validSaved(p: unknown): p is SavedPosition {
  if (!p || typeof p !== 'object') return false
  const { best, moves, at } = p as SavedPosition
  return !!best && typeof best.uci === 'string' && typeof best.san === 'string' && validScore(best.score) &&
    Number.isFinite(best.depth) && !!moves && typeof moves === 'object' && Number.isFinite(at) &&
    Object.values(moves).every((m) => !!m && validScore(m.score) && Number.isFinite(m.depth))
}

/** The readable positions of kept results, none if another Stockfish build scored them. */
function keptPositions(kept: SavedScores | undefined): [string, SavedPosition][] {
  if (kept?.engine !== ENGINE_VERSION || !kept.positions || typeof kept.positions !== 'object') return []
  return Object.entries(kept.positions).filter((e): e is [string, SavedPosition] => validSaved(e[1]))
}

/** The entry for `key`, added if missing; past `max` entries the oldest one no board shows goes. */
function boundedEntry<V>(map: Map<string, V>, key: string, make: () => V, max: number, shown: Map<string, unknown>): V {
  let entry = map.get(key)
  if (!entry) {
    entry = make()
    map.set(key, entry)
    if (map.size > max) {
      for (const old of map.keys()) {
        if (old !== key && !shown.has(old)) {
          map.delete(old)
          break
        }
      }
    }
  }
  return entry
}

function sameScore(a: Score, b: Score): boolean {
  return a.cp === b.cp && a.mate === b.mate
}

export class Analysis {
  status: EngineStatus = 'off'
  /** How deep boards are searched, on every page. */
  depth = loadDepth()
  private engine: UciEngine | null = null
  private readonly cache = new Map<string, PositionAnalysis>()
  /** Bulk scoring's entries by depth and position, whatever moves each was asked about. */
  private readonly scored = new Map<string, PositionAnalysis[]>()
  /** Bulk scoring's results to keep, from earlier visits and this one (savedId). */
  private readonly saved = new Map<string, SavedPosition>()
  private scoreStore: ScoreStore | null = null
  /** False while the kept results are read: bulk scoring waits for them. */
  private savedLoaded = true
  private unsaved = false
  private saveTimer: ReturnType<typeof setTimeout> | null = null
  private readonly evals = new Map<string, PositionEval>()
  /** Positions on screen with their evaluation switched on, in the order they were added. */
  private readonly watched = new Map<string, number>()
  private readonly lineCache = new Map<string, PositionLines>()
  /** Positions on screen with their top lines shown, like `watched`. */
  private readonly watchedLines = new Map<string, { fen: string; count: number; boards: number }>()
  private work: Target[] = []
  private running: string | null = null
  private readonly listeners = new Set<() => void>()
  private version = 0
  private timer: ReturnType<typeof setTimeout> | null = null
  private releaseTimer: ReturnType<typeof setTimeout> | null = null

  subscribe = (fn: () => void) => {
    this.listeners.add(fn)
    return () => {
      this.listeners.delete(fn)
    }
  }

  getVersion = () => this.version

  /** The depth from which scores count as settled. Without a limit they go on improving after it. */
  get settled(): number {
    return this.depth === UNLIMITED ? DEFAULT_DEPTH : this.depth
  }

  get(t: Target): PositionAnalysis | undefined {
    const key = this.key(t)
    if (t.depth) return this.scoreEntry(t, t.depth, key)
    const a = this.cache.get(key)
    if (a) this.sync(a)
    return a
  }

  /**
   * Keeps bulk scoring's results in `store` between visits, and starts from the ones kept there.
   * Bulk scoring waits until they are read. Nothing else is kept.
   */
  keepScores(store: ScoreStore): void {
    if (store === this.scoreStore || !store.persistent) return
    const first = !this.scoreStore
    this.scoreStore = store
    this.savedLoaded = false
    void store.get<SavedScores>(SCORES_KEY).then((kept) => {
      // Results from this visit are newer.
      for (const [id, p] of keptPositions(kept)) if (!this.saved.has(id)) this.saved.set(id, p)
    }).catch(() => {
      // Scoring starts over, as without a store.
    }).finally(() => {
      if (this.scoreStore !== store) return
      this.savedLoaded = true
      this.notifySoon()
      this.pump()
    })
    if (first && typeof document !== 'undefined' && typeof window !== 'undefined') {
      // A reload or a closed tab still keeps the latest results.
      document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && void this.saveScores())
      window.addEventListener('pagehide', () => void this.saveScores())
    }
  }

  /** The open search of exactly this position, finished or not. */
  evalOf(fen: string): PositionEval | undefined {
    return this.evals.get(fen)
  }

  /** True once the open search of this position reached the chosen depth. */
  evalDone(e: PositionEval, depth = this.depth): boolean {
    return Math.max(e.depth, e.done) >= depth
  }

  /** The top lines of exactly this position, finished or not. */
  linesOf(fen: string, count: number): PositionLines | undefined {
    return this.lineCache.get(linesKey(fen, count))
  }

  /** True once the search of these lines finished at the chosen depth. */
  linesDone(l: PositionLines, depth = this.depth): boolean {
    return l.done >= depth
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
    return this.hold(() => {
      const left = this.watchedLines.get(key)
      if (left && --left.boards <= 0) this.watchedLines.delete(key)
    })
  }

  /** Positions to analyse, most urgent first. An empty list lets the engine rest. */
  focus(targets: Target[]): void {
    this.work = targets.filter((t) => t.moves.length > 0)
    if (this.work.length) this.ensureEngine()
    this.pump()
    this.releaseWhenIdle()
  }

  /**
   * Evaluates a position while a board shows it with its evaluation on. Call the
   * returned function when the board shows something else or the evaluation goes off.
   */
  watch(fen: string): () => void {
    this.watched.set(fen, (this.watched.get(fen) ?? 0) + 1)
    return this.hold(() => {
      const left = (this.watched.get(fen) ?? 1) - 1
      if (left > 0) this.watched.set(fen, left)
      else this.watched.delete(fen)
    })
  }

  /** Starts the engine for a board just counted, and returns the board's once-only release. */
  private hold(uncount: () => void): () => void {
    this.cancelRelease()
    this.ensureEngine()
    this.pump()
    let active = true
    return () => {
      if (!active) return
      active = false
      uncount()
      this.pump()
      this.releaseWhenIdle()
    }
  }

  setDepth(depth: number): void {
    this.depth = depth
    void writeLocal(SETTINGS_KEY, JSON.stringify({ depth }))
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
    return `${t.depth ? `score ${t.depth}|` : ''}${t.fen}|${t.moves.join(' ')}`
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

  /** Nothing on screen needs the engine. */
  private idle(): boolean {
    return !this.watched.size && !this.watchedLines.size && !this.work.length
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
    const url = new URL(`engine/stockfish-${stockfishPackage.version}.js`, document.baseURI).href
    const engine = new UciEngine(url, (state) => {
      if (this.engine !== engine) return
      if (state === 'ready') {
        this.status = 'ready'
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

  /** Whether a branch point is done at the chosen depth. Its open search is the one its evaluation uses. */
  private sync(a: PositionAnalysis): void {
    a.movesDone = a.searched >= this.settled
    const e = this.evals.get(a.fen)
    a.bestDone = !!e && this.evalDone(e, this.settled)
    if (!e) return
    if (e.move && e.score && (!a.best || e.depth > a.best.depth ||
      (e.depth === a.best.depth && (e.move !== a.best.uci || !sameScore(e.score, a.best.score))))) {
      const san = a.best?.uci === e.move ? a.best.san : sanOf(a.fen, e.move)
      a.best = { uci: e.move, score: e.score, depth: e.depth, san }
    }
  }

  private evalJob(fen: string, depth: number): Job | null {
    const e = this.evals.get(fen)
    return e && this.evalDone(e, depth) ? null : { kind: 'eval', key: `eval|${depth}|${fen}`, fen, depth }
  }

  private linesJob(fen: string, count: number, depth: number): Job | null {
    const l = this.lineCache.get(linesKey(fen, count))
    return l && this.linesDone(l, depth) ? null : { kind: 'lines', key: `lines|${depth}|${count}|${fen}`, fen, count, depth }
  }

  private movesJob(target: Target, depth: number): Job | null {
    const key = this.key(target)
    const searched = this.cache.get(key)?.searched ?? 0
    return searched >= depth ? null : { kind: 'moves', key: `moves|${depth}|${key}`, entry: key, target, depth }
  }

  /** Bulk scoring: Stockfish's choice first, then only the moves that aren't it or scored yet. */
  private scoreJob(target: Target, depth: number, key: string): Job | null {
    const finished = this.cache.get(key)?.movesDone
    const a = this.scoreEntry(target, depth, key)
    if (!a?.bestDone) return { kind: 'best', key: `best|${key}`, entry: key, target, depth }
    if (a.movesDone) {
      if (!finished) this.notifySoon()
      return null
    }
    return { kind: 'moves', key: `moves|${key}`, entry: key, target: { fen: target.fen, moves: this.unscored(a, target, depth) }, depth }
  }

  /** Bulk scoring's entry for a target, from what is known in its position at this depth. */
  private scoreEntry(target: Target, depth: number, key: string): PositionAnalysis | undefined {
    const a = this.cache.get(key) ?? this.seed(key, target, depth)
    if (a?.bestDone && !a.movesDone && !this.unscored(a, target, depth).length) {
      const best = a.best
      if (best && target.moves.includes(best.uci) && !a.moves.has(best.uci))
        a.moves.set(best.uci, { uci: best.uci, score: best.score, depth: best.depth })
      a.movesDone = true
    }
    return a
  }

  /** The moves of a target still to search once Stockfish's choice is known. */
  private unscored(a: PositionAnalysis, target: Target, depth: number): string[] {
    return target.moves.filter((m) => m !== a.best?.uci && (a.moves.get(m)?.depth ?? 0) < depth)
  }

  /** A new set of moves where bulk scoring already found Stockfish's choice at this depth, in this
   * visit or a kept one: starts from that and from the moves scored there. */
  private seed(key: string, target: Target, depth: number): PositionAnalysis | undefined {
    const others = (this.scored.get(key.slice(0, key.lastIndexOf('|'))) ?? []).filter((o) => o.bestDone)
    const kept = this.saved.get(savedId(depth, target.fen))
    if (!others.length && !kept) return undefined
    const a = this.entry(key, target.fen)
    if (kept) {
      a.best = { ...kept.best }
      a.bestDone = true
      for (const m of target.moves) {
        const score = kept.moves[m]
        if (score) a.moves.set(m, { uci: m, score: score.score, depth: score.depth })
      }
    }
    for (const o of others) {
      if (!a.bestDone || (o.best?.depth ?? -1) > (a.best?.depth ?? -1)) {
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

  /** Keeps bulk scoring's results for the next visit (keepScores). */
  private remember(depth: number, fen: string, a: PositionAnalysis): void {
    if (!this.scoreStore || !a.bestDone || !a.best) return
    const id = savedId(depth, fen)
    const kept = this.saved.get(id)
    const p: SavedPosition = kept ?? { best: { ...a.best }, moves: {}, at: 0 }
    if (a.best.depth >= p.best.depth) p.best = { uci: a.best.uci, san: a.best.san, score: a.best.score, depth: a.best.depth }
    for (const [m, score] of a.moves) {
      if (score.depth >= depth && score.depth >= (p.moves[m]?.depth ?? 0)) p.moves[m] = { score: score.score, depth: score.depth }
    }
    p.at = Date.now()
    this.saved.set(id, p)
    this.unsaved = true
    this.saveTimer ??= setTimeout(() => {
      this.saveTimer = null
      void this.saveScores()
    }, SAVE_DELAY)
  }

  /** Writes the results not kept yet, with those another tab kept in the meantime. */
  private async saveScores(): Promise<void> {
    const store = this.scoreStore
    if (!store || !this.unsaved) return
    this.unsaved = false
    if (this.saveTimer) clearTimeout(this.saveTimer)
    this.saveTimer = null
    try {
      for (const [id, p] of keptPositions(await store.get<SavedScores>(SCORES_KEY))) {
        if (p.at > (this.saved.get(id)?.at ?? -1)) this.saved.set(id, p)
      }
      const newest = [...this.saved].sort((a, b) => b[1].at - a[1].at)
      for (const [id] of newest.slice(SAVED_LIMIT)) this.saved.delete(id)
      const scores: SavedScores = { engine: ENGINE_VERSION, positions: Object.fromEntries(newest.slice(0, SAVED_LIMIT)) }
      await store.put({ [SCORES_KEY]: scores })
    } catch {
      // Another tab replaced or deleted the data, or the store is full: these stay in this tab.
    }
  }

  /**
   * The branch point on screen, then the boards on screen, then the next branch points. A
   * position's top lines also evaluate it, so it needs no open search of its own. Bulk scoring
   * (targets with a depth) is never on screen: it waits for the boards, until their scores are
   * settled when their depth is unlimited.
   */
  private nextJob(): Job | null {
    const bulk = this.work.filter((t) => t.depth)
    const [first, ...next] = this.work.filter((t) => !t.depth)
    const lines = [...this.watchedLines.values()]
    const open = new Set([...(first ? [first.fen] : []), ...this.watched.keys()])
    for (const { fen } of lines) open.delete(fen)
    const screen = [
      ...(first ? [(depth: number) => this.movesJob(first, depth)] : []),
      ...lines.map(({ fen, count }) => (depth: number) => this.linesJob(fen, count, depth)),
      ...[...open].map((fen) => (depth: number) => this.evalJob(fen, depth)),
    ]
    const scoring = this.bulkJob(bulk)
    const shared = screen.length > 1
    const turns = [
      ...(shared ? [QUICK_DEPTH] : []),
      ...(this.depth === UNLIMITED && (shared || scoring) ? DEEPER : [this.depth]),
    ]
    for (const depth of turns) {
      for (const search of screen) {
        const job = search(depth)
        if (job) return job
      }
      if (scoring && depth >= this.settled) return scoring
    }
    for (const target of next) {
      const job = this.movesJob(target, this.settled) ?? this.evalJob(target.fen, this.settled)
      if (job) return job
    }
    return null
  }

  /** Bulk scoring starts from the results kept from earlier visits, once they are read. */
  private bulkJob(targets: Target[]): Job | null {
    if (!this.savedLoaded) return null
    for (const target of targets) {
      const job = this.scoreJob(target, target.depth!, this.key(target))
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
    try {
      if (job.kind === 'moves') this.searchMoves(engine, job.entry, job.target, job.depth)
      else if (job.kind === 'best') this.searchBest(engine, job.entry, job.target, job.depth)
      else if (job.kind === 'lines') this.searchLines(engine, job.fen, job.count, job.depth)
      else this.searchPosition(engine, job.fen, job.depth)
    } catch {
      this.running = null
    }
  }

  private entry(key: string, fen: string): PositionAnalysis {
    let entry = this.cache.get(key)
    if (!entry) {
      entry = {
        fen,
        turn: turnOf(fen),
        moves: new Map(),
        searched: 0,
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
        const score = toWhite(line.score, a.turn)
        const prev = a.moves.get(line.move)
        if (!prev || line.depth >= prev.depth) a.moves.set(line.move, { uci: line.move, score, depth: line.depth })
        this.notifySoon()
      },
      onEnd: (completed) => {
        this.running = null
        const reached = target.moves.every((m) => (a.moves.get(m)?.depth ?? 0) >= depth)
        if (completed || reached) {
          a.searched = Math.max(a.searched, depth)
          a.movesDone = true
        }
        if (key.startsWith('score ')) this.remember(depth, target.fen, a)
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
          this.remember(depth, target.fen, a)
        }
        this.notifySoon()
        this.pump()
      },
    })
  }

  private searchPosition(engine: UciEngine, fen: string, depth: number): void {
    const turn = turnOf(fen)
    engine.start({
      fen,
      multipv: 1,
      depth,
      onInfo: (line) => {
        if (line.multipv === 1 && this.recordEval(fen, turn, line)) this.notifySoon()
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

  private searchLines(engine: UciEngine, fen: string, count: number, depth: number): void {
    const turn = turnOf(fen)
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
        // The best line is the position's evaluation, for its bar.
        if (i === 0) this.recordEval(fen, turn, line)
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

  /** A search's best line is its position's evaluation, unless the one known is deeper. */
  private recordEval(fen: string, turn: Color, line: InfoLine): boolean {
    const e = this.evalEntry(fen)
    if (line.depth < e.depth) return false
    e.score = toWhite(line.score, turn)
    e.depth = line.depth
    e.move = line.move
    return true
  }

  private linesEntry(fen: string, count: number): PositionLines {
    return boundedEntry(this.lineCache, linesKey(fen, count), () => ({ fen, count, lines: [], done: 0 }), MAX_LINES, this.watchedLines)
  }

  private evalEntry(fen: string): PositionEval {
    return boundedEntry(this.evals, fen, () => ({ fen, score: null, depth: 0, move: null, done: 0 }), MAX_EVALS, this.watched)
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
  useSyncExternalStore(analysis.subscribe, analysis.getVersion, analysis.getVersion)
  return analysis
}
