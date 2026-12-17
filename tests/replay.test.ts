import { describe, expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { buildDeck, type Exercise } from '../src/practice/deck'
import { buildLines, positionBefore, type LineOptions } from '../src/practice/lines'
import {
  deviationPlies,
  nextDelay,
  planTurns,
  playbackDelay,
  revealAfterMiss,
  reviewStart,
} from '../src/practice/playback'
import { buildRepertoire, moveComments } from '../src/repertoire'

function exercises(pgn: string, opts: Partial<LineOptions> = {}) {
  const rep = buildRepertoire(parsePgn(pgn).games)
  const lines = buildLines(rep, { color: 'w', maxMove: null, chapters: null, ...opts })
  return buildDeck(lines, opts.chapters ?? null)
}

const deck = exercises(`1.e4 e5 (1...c5 2.Nf3 d6 3.d4) 2.Nf3 Nc6 (2...Nf6 3.Nxe5)
  3.Bb5 (3.Bc4 Nf6 4.d3) a6 (3...Nf6 4.O-O) 4.Ba4 Nf6 (4...d6) 5.O-O *`)
const at = (san: string) => deck.find((item) => item.move.san === san)!
const last = deck.find((item) => item.ply === 8)!

describe('review replay', () => {
  it.each([true, false])('applies a Browse moves choice to one question only (new: %s)', (firstTime) => {
    const preferences = { newMoveStart: 'watch', replayScope: 'last' } as const
    const from = reviewStart(last, null, preferences.replayScope)
    expect(planTurns(last, firstTime, from, preferences, 'skip')).toMatchObject([{ ply: last.ply, playback: null }])
    expect(planTurns(last, firstTime, from, preferences, 'play').map((turn) => turn.ply)).toEqual([0, 2, 4, 6, 8])
    expect(planTurns(last, firstTime, from, preferences)[0].playback).toEqual({
      kind: 'replay',
      ply: firstTime ? 0 : from,
    })
  })

  it('chooses independently how to reach new moves and reviews', () => {
    const settings = { newMoveStart: 'watch', replayScope: 'play' } as const
    const from = reviewStart(last, null, settings.replayScope)
    expect(from).toBeNull()
    expect(planTurns(last, true, from, settings).map((t) => t.playback)).toEqual([{ kind: 'replay', ply: 0 }])
    expect(planTurns(last, false, from, settings).map((t) => t.ply)).toEqual([0, 2, 4, 6, 8])
    expect(planTurns(at('e4'), true, from, settings)[0].playback).toBeNull()
    expect(planTurns(last, true, 3, { newMoveStart: 'skip' })).toMatchObject([{ ply: 8, playback: null }])
    expect(planTurns(last, false, 3, { replayScope: 'skip' })).toMatchObject([{ ply: 8, playback: null }])
    expect(reviewStart(last, at('Ba4'), 'skip')).toBeNull()
  })

  it('plays the opening reply before each Black turn in a hands-on review', () => {
    const [, item] = exercises('1.e4 c5 2.Nf3 d6 *', { color: 'b' })
    const turns = planTurns(item, false, null, { replayScope: 'play' })
    expect(turns.map((t) => t.playback)).toEqual([
      { kind: 'reply', ply: 0 },
      { kind: 'reply', ply: 2 },
    ])
    expect(planTurns(item, true, 0, { newMoveStart: 'skip' })[0].playback).toBeNull()
  })

  it('starts before one or two opposing choices, ignoring our own forks and unanswered replies', () => {
    expect(reviewStart(last, null, 'full')).toBe(0)
    expect(reviewStart(last, null)).toBe(3) // 2...Nc6
    expect(reviewStart(last, null, 'last')).toBe(5) // 3...a6, not the unanswered 4...d6
    expect(reviewStart(at('d3'), null, 'last')).toBe(3) // 3.Bc4 is our choice
    expect(reviewStart(at('d4'), null, 'two')).toBe(0) // only one opponent fork
  })

  it('keeps the board when possible and still rehearses every earlier move on the first encounter', () => {
    expect(reviewStart(last, at('e4'), 'last')).toBe(1)
    expect(reviewStart(last, at('Ba4'))).toBe(7)
    expect(reviewStart(at('Bb5'), at('Bc4'))).toBeNull()
    expect(reviewStart(at('e4'), null)).toBeNull()
    const from = reviewStart(last, null)
    expect(planTurns(last, false, from)[0].playback).toEqual({ kind: 'replay', ply: 3 })
    expect(planTurns(last, true, from).map((turn) => turn.ply)).toEqual([0, 2, 4, 6, 8])
  })

  it('uses only the selected chapters for forks and the default reply', () => {
    const pgn = '[Event "A"]\n1.e4 e5 2.Nf3 *\n[Event "B"]\n1.e4 c5 2.Nf3 *\n[Event "C"]\n1.e4 e6 2.d4 *'
    const [, only] = exercises(pgn, { chapters: [1] })
    expect(reviewStart(only, null, 'last')).toBe(0)
    expect(deviationPlies(only, new Map())).toEqual(new Set())
    const [, primary, other] = exercises(pgn, { chapters: [1, 2] })
    expect(reviewStart(primary, null, 'last')).toBe(1)
    expect(deviationPlies(primary, new Map())).toEqual(new Set())
    expect(deviationPlies(other, new Map())).toEqual(new Set([1]))
  })
})

describe('hints and timing', () => {
  it('keeps the original reveal rules unless the player overrides them', () => {
    expect(revealAfterMiss(undefined, true, 1)).toBe(true)
    expect(revealAfterMiss('default', false, 1)).toBe(false)
    expect(revealAfterMiss(undefined, false, 2)).toBe(true)
    for (const isNew of [true, false]) {
      expect(revealAfterMiss('manual', isNew, 5)).toBe(false)
      expect(revealAfterMiss('first', isNew, 1)).toBe(true)
      expect(revealAfterMiss('second', isNew, 1)).toBe(false)
      expect(revealAfterMiss('second', isNew, 2)).toBe(true)
    }
  })

  it('uses the selected pause only on changed replies and keeps it separate from advancement', () => {
    expect(playbackDelay(5, 5, 2, 2, true, 700) - playbackDelay(5, 5, 2, 2, false, 700)).toBe(350)
    expect(playbackDelay(3, 5, 1, 2, true, -1)).toBe(playbackDelay(3, 5, 1, 2, true))
    expect(nextDelay(undefined, true)).toBe(800)
    expect(nextDelay(0, false)).toBe(1350)
    expect(nextDelay(-1, true)).toBe(800)
    for (const correct of [true, false]) expect(nextDelay(3000, correct)).toBe(3000)
  })

  it('waits for Next on readable PGN notes only when the delay is automatic', () => {
    const [plain, annotated] = exercises('1.e4 {[%clk 0:04:32] [%eval 0.19]} e5 2.Nf3 {攻击中心。} *')
    const text = (item: Exercise) => moveComments(item.move).join(' ')
    expect(nextDelay(undefined, true, text(plain))).toBe(800)
    expect(nextDelay(0, false, '!?')).toBe(1350)
    for (const correct of [true, false]) {
      expect(nextDelay(undefined, correct, text(annotated))).toBeNull()
      expect(nextDelay(0, correct, 'Attack the centre.')).toBeNull()
      expect(nextDelay(500, correct, text(annotated))).toBe(500)
      expect(nextDelay(5000, correct, text(annotated))).toBe(5000)
    }
  })
})

describe('changed replies', () => {
  const key = (item: Exercise, ply: number) => positionBefore(item.line, ply).key

  it('compares each opponent choice with its last occurrence, then with the main line if unseen', () => {
    expect(deviationPlies(last, new Map())).toEqual(new Set())
    expect(deviationPlies(at('Nxe5'), new Map())).toEqual(new Set([3]))
    const replies = new Map([
      [key(last, 1), 'e7e5'],
      [key(last, 3), 'g8f6'],
      [key(last, 4), 'f1c4'], // our own alternative
      [key(last, 5), 'g8f6'],
    ])
    expect(deviationPlies(at('Nxe5'), replies)).toEqual(new Set())
    expect(deviationPlies(last, replies)).toEqual(new Set([3, 5]))
    expect(deviationPlies(at('Bb5'), replies)).toEqual(new Set([3])) // stop at the target
  })

  it('counts the first move and the move just before a prompt when playing Black', () => {
    const black = exercises('1.e4 (1.d4 d5) c5 2.Nf3 (2.Nc3 Nc6) d6 *', { color: 'b' })
    const nc6 = black.find((item) => item.move.san === 'Nc6')!
    expect(reviewStart(nc6, null, 'last')).toBe(2)
    expect(reviewStart(nc6, null, 'two')).toBe(0)
    expect(deviationPlies(nc6, new Map([[nc6.line.start.key, 'd2d4']]))).toEqual(new Set([0, 2]))
  })

  it('paces replay by its length and extends the pause after a deviation even on the last move', () => {
    expect(playbackDelay(15, 20, 1, 15)).toBe(playbackDelay(0, 5, 1))
    expect(playbackDelay(16, 20, 1, 15)).toBe(playbackDelay(1, 5, 1))
    expect(playbackDelay(16, 20, 1)).toBeLessThan(playbackDelay(16, 20, 1, 15))
    for (const played of [16, 18, 20]) {
      const changed = playbackDelay(played, 20, 1, 15, true)
      expect(changed).toBeGreaterThan(playbackDelay(played, 20, 1, 15))
      expect(playbackDelay(played, 20, 2, 15, true)).toBe(changed / 2)
    }
  })
})
