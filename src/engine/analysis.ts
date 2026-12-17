// Engine analysis for branch points. One shared engine and cache for the whole app.
//
// For each branch point the engine runs two searches: first only the candidate moves of
// the file (MultiPV, so each gets its own score), then an open search to find the
// engine's own favourite, which may not be in the file. The branch point on screen comes
// first; the next few are analysed in the background so "Next" usually shows scores at once.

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
}

export { uciOf }

export const DEPTHS = [14, 18, 22] as const
const DEFAULT_DEPTH = 18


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

interface Job {
  key: string
  target: Target
  phase: 'moves' | 'best'
}

class Analysis {
  status: EngineStatus = 'off'
  engineName = 'Stockfish'
  enabled: boolean
  depth: number
  private engine: UciEngine | null = null
  private readonly cache = new Map<string, PositionAnalysis>()
  private work: Target[] = []
  private running: { key: string; phase: Job['phase'] } | null = null
  private readonly listeners = new Set<() => void>()
  private version = 0
  private timer: ReturnType<typeof setTimeout> | null = null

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

  get(t: Target): PositionAnalysis | undefined {
    return this.cache.get(this.key(t))
  }

  /** Positions to analyse, most urgent first. An empty list lets the engine rest. */
  focus(targets: Target[]): void {
    this.work = targets.filter((t) => t.moves.length > 0)
    if (this.enabled && this.work.length) this.ensureEngine()
    this.pump()
  }

  setEnabled(on: boolean): void {
    this.enabled = on
    this.save()
    if (on) {
      if (this.status === 'failed') this.status = 'off'
      if (this.work.length) this.ensureEngine()
      this.pump()
    } else {
      this.engine?.terminate()
      this.engine = null
      this.running = null
      this.status = 'off'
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
    return `${this.depth}|${t.fen}|${t.moves.join(' ')}`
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

  private nextJob(): Job | null {
    for (const target of this.work) {
      const key = this.key(target)
      const a = this.cache.get(key)
      if (!a || !a.movesDone) return { key, target, phase: 'moves' }
      if (!a.bestDone) return { key, target, phase: 'best' }
    }
    return null
  }

  private pump(): void {
    const engine = this.engine
    if (!engine || this.status !== 'ready' || !this.enabled) return
    const job = this.nextJob()
    if (engine.busy) {
      const r = this.running
      if (!job || !r || r.key !== job.key || r.phase !== job.phase) engine.stop()
      return
    }
    if (job) this.start(engine, job)
  }

  private start(engine: UciEngine, { key, target, phase }: Job): void {
    const depth = this.depth
    let entry = this.cache.get(key)
    if (!entry) {
      entry = {
        fen: target.fen,
        turn: target.fen.split(' ')[1] === 'b' ? 'b' : 'w',
        moves: new Map(),
        movesDone: false,
        best: null,
        bestDone: false,
      }
      this.cache.set(key, entry)
    }
    const a = entry
    this.running = { key, phase }
    try {
      engine.start({
        fen: target.fen,
        moves: phase === 'moves' ? target.moves : undefined,
        multipv: phase === 'moves' ? target.moves.length : 1,
        depth,
        onInfo: (line) => {
          const score = toWhite(line.score, a.turn)
          if (phase === 'moves') {
            const prev = a.moves.get(line.move)
            if (!prev || line.depth >= prev.depth) a.moves.set(line.move, { uci: line.move, score, depth: line.depth })
          } else if (line.multipv === 1 && (!a.best || line.depth >= a.best.depth)) {
            const san = a.best?.uci === line.move ? a.best.san : sanOf(a.fen, line.move)
            a.best = { uci: line.move, score, depth: line.depth, san }
          }
          this.notifySoon()
        },
        onEnd: (completed) => {
          this.running = null
          if (phase === 'moves') {
            const reached = target.moves.every((m) => (a.moves.get(m)?.depth ?? 0) >= depth)
            if (completed || reached) a.movesDone = true
          } else if (completed || (a.best?.depth ?? 0) >= depth) {
            a.bestDone = true
          }
          this.notifySoon()
          this.pump()
        },
      })
    } catch {
      this.running = null
    }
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
