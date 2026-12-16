import { describe, expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { buildLines, type LineOptions, type PracticeLine } from '../src/practice/lines'
import { atDepth, buildDeck, replayStart, type Exercise } from '../src/practice/deck'
import { planTurns, playbackDelay, playbackSpeed } from '../src/practice/playback'
import {
  answer,
  countMoves,
  INTERVALS,
  moveStatus,
  pickNext,
  summarize,
  type Attempt,
  type Progress,
} from '../src/practice/srs'
import { SAMPLES } from '../src/sample'
import { buildRepertoire } from '../src/repertoire'
import { lineText } from '../src/ui/format'

function lines(pgn: string, opts: Partial<LineOptions> = {}): PracticeLine[] {
  const rep = buildRepertoire(parsePgn(pgn).games)
  return buildLines(rep, { color: 'w', maxMove: null, chapters: null, ...opts })
}

const texts = (ls: PracticeLine[]) => ls.map((l) => lineText(l.moves))

function exercises(pgn: string, opts: Partial<LineOptions> = {}) {
  return buildDeck(lines(pgn, opts), opts.chapters ?? null)
}

describe('replay before a decision', () => {
  const deck = exercises('1.e4 e5 (1...c5 2.Nf3 d6 3.d4) 2.Nf3 Nc6 3.Bb5 (3.Bc4) *')
  const [e4, open, sicilian, bb5, bc4, d4] = deck

  it('starts at the root on entry and when switching variations', () => {
    expect(replayStart(e4, null)).toBeNull()
    expect(replayStart(bb5, null)).toBe(0)
    expect(replayStart(d4, open)).toBe(0)
    expect(replayStart(open, sicilian)).toBe(0)
  })

  it('continues from the last answer and stops before the requested move', () => {
    const remaining = (item: Exercise, previous: Exercise) =>
      item.line.moves.slice(replayStart(item, previous)!, item.ply).map((move) => move.san)
    expect(remaining(open, e4)).toEqual(['e5'])
    expect(remaining(bb5, e4)).toEqual(['e5', 'Nf3', 'Nc6'])
    expect(remaining(d4, sicilian)).toEqual(['d6'])
  })

  it('skips playback when retrying or practicing a different response on the same board', () => {
    expect(replayStart(bb5, bb5)).toBeNull()
    expect(replayStart(bc4, bb5)).toBeNull()
  })

  it('plays White’s first move for Black and honors custom starting positions', () => {
    const [black] = exercises('1.e4 c6 *', { color: 'b' })
    expect(replayStart(black, null)).toBe(0)
    const [fromFen] = exercises('[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"]\n1...c5 2.Nf3 *')
    expect(replayStart(fromFen, null)).toBe(0)
    expect(fromFen.line.moves.slice(0, fromFen.ply).map((move) => move.san)).toEqual(['c5'])
  })
})

describe('learning a new move', () => {
  const pgn = '1.e4 e5 (1...c5 2.Nf3 d6 3.d4) 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 *'
  const deck = exercises(pgn)

  it('requires all earlier moves on our side, stopping at the chosen move', () => {
    const [e4, nf3, , bb5] = deck
    const turns = planTurns(bb5, true, replayStart(bb5, nf3))
    expect(turns.map((t) => t.key)).toEqual([e4.key, nf3.key, bb5.key])
    expect(turns.map((t) => t.playback)).toEqual([null, { kind: 'reply', ply: 1 }, { kind: 'reply', ply: 3 }])
    expect(turns.map((t) => t.position)).toEqual([e4.position, nf3.position, bb5.position])
    expect(turns.map((t) => t.move.san)).toEqual(['e4', 'Nf3', 'Bb5'])
    expect(planTurns(e4, true, null).map((t) => t.ply)).toEqual([0])
  })

  it('uses the correct branch even when the same move is played in both', () => {
    const [e4, , sicilian, , d4] = deck
    const turns = planTurns(d4, true, 0)
    expect(turns.map((t) => t.key)).toEqual([e4.key, sicilian.key, d4.key])
    expect(turns.slice(1).map((t) => d4.line.moves[t.playback!.ply].san)).toEqual(['c5', 'd6'])
  })

  it('plays White first for Black unless the PGN starts with Black to move', () => {
    const [c6, d5] = exercises('1.e4 c6 2.d4 d5 3.Nc3 dxe4 *', { color: 'b' })
    const turns = planTurns(d5, true, 0)
    expect(turns.map((t) => t.key)).toEqual([c6.key, d5.key])
    expect(turns.map((t) => t.playback)).toEqual([
      { kind: 'reply', ply: 0 },
      { kind: 'reply', ply: 2 },
    ])
    const [start, next] = exercises(
      '[FEN "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1"]\n1...c5 2.Nf3 d6 *',
      { color: 'b' },
    )
    const fromFen = planTurns(next, true, 0)
    expect(fromFen[0].position).toBe(start.position)
    expect(fromFen.map((t) => t.playback)).toEqual([null, { kind: 'reply', ply: 1 }])
  })

  it('keeps automatic playback for reviews, including a direct continuation', () => {
    const [, nf3, , bb5] = deck
    for (const previous of [null, nf3, bb5]) {
      const from = replayStart(bb5, previous)
      const turns = planTurns(bb5, false, from)
      expect(turns.map((t) => t.key)).toEqual([bb5.key])
      expect(turns[0].playback).toEqual(from == null ? null : { kind: 'replay', ply: from })
    }
  })

  it('scales replies and replays together, with a safe default for old or invalid settings', () => {
    expect(playbackSpeed()).toBe(1)
    expect(playbackSpeed(0)).toBe(1)
    expect(playbackSpeed(1.5)).toBe(1.5)
    for (const ply of [0, 1, 18, 20]) {
      const normal = playbackDelay(ply, 20, 1)
      expect(playbackDelay(ply, 20, 0.5)).toBe(normal * 2)
      expect(playbackDelay(ply, 20, 2)).toBe(normal / 2)
    }
  })
})

describe('practice lines', () => {
  it('has one line per way through the file, ending on your own move', () => {
    const ls = lines('1. e4 e5 (1... c5 2. Nf3 d6 3. d4) 2. Nf3 Nc6 3. Bb5 a6 *')
    expect(texts(ls)).toEqual(['1.e4 e5 2.Nf3 Nc6 3.Bb5', '1.e4 c5 2.Nf3 d6 3.d4'])
    expect(ls[0].mine).toEqual([0, 2, 4])
    expect(ls[0].cards).toHaveLength(3)
  })

  it('works for Black: White moves first and Black ends the line', () => {
    const ls = lines('1. e4 c6 2. d4 d5 (2... g6) 3. e5 *', { color: 'b' })
    expect(texts(ls)).toEqual(['1.e4 c6 2.d4 d5', '1.e4 c6 2.d4 g6'])
    expect(ls[0].mine).toEqual([1, 3])
  })

  it('drops a line whose only difference is an opponent move you have no answer to', () => {
    const ls = lines('1. e4 e5 2. Nf3 Nc6 (2... d6) 3. Bb5 *')
    expect(texts(ls)).toEqual(['1.e4 e5 2.Nf3 Nc6 3.Bb5'])
  })

  it('keeps every one of your moves when the file has several (an unreduced file)', () => {
    const ls = lines('1. e4 (1. d4 d5 2. c4) 1... e5 2. Nf3 (2. Bc4) *')
    expect(texts(ls)).toEqual(['1.e4 e5 2.Nf3', '1.e4 e5 2.Bc4', '1.d4 d5 2.c4'])
  })

  it('stops at the chosen move number and merges lines that only differ later', () => {
    const pgn = '1. e4 e5 2. Nf3 Nc6 3. Bb5 (3. Bc4 Bc5 4. c3) 3... a6 4. Ba4 *'
    expect(texts(lines(pgn, { maxMove: 2 }))).toEqual(['1.e4 e5 2.Nf3'])
    expect(texts(lines(pgn, { maxMove: 3 }))).toEqual(['1.e4 e5 2.Nf3 Nc6 3.Bb5', '1.e4 e5 2.Nf3 Nc6 3.Bc4'])
    expect(lines(pgn)).toHaveLength(2)
  })

  it('stops a transposing move order where it joins a line practiced earlier', () => {
    const ls = lines('1. d4 d5 2. c4 c6 3. Nc3 (3. Nf3 Nf6 4. e3 Bf5 5. Nc3) 3... Nf6 4. e3 Bf5 5. Nf3 e6 6. Nh4 *')
    expect(texts(ls)).toEqual([
      '1.d4 d5 2.c4 c6 3.Nc3 Nf6 4.e3 Bf5 5.Nf3 e6 6.Nh4',
      '1.d4 d5 2.c4 c6 3.Nf3 Nf6 4.e3 Bf5 5.Nc3',
    ])
    expect(ls[1].joins).toBe(ls[0].moves[8].pos)
    // 5.Nc3 and 5.Nf3 reach the same position, so the 6.Nh4 card is shared, not repeated.
    expect(ls[1].cards).toHaveLength(5)
  })

  it('can be limited to some chapters', () => {
    const pgn = `[Event "A"]\n\n1. e4 e5 2. Nf3 *\n\n[Event "B"]\n\n1. d4 d5 2. c4 *`
    expect(texts(lines(pgn, { chapters: [1] }))).toEqual(['1.d4 d5 2.c4'])
    expect(lines(pgn, { chapters: [1] })[0].chapter).toBe(1)
    expect(lines(pgn)).toHaveLength(2)
  })

  it('has nothing to practice when the file only has opponent moves', () => {
    expect(lines('1. e4 *', { color: 'b' })).toEqual([])
  })
})

describe('spaced repetition', () => {
  const H = 3_600_000

  it('climbs the ladder on due, correct answers and drops to the bottom on a mistake', () => {
    let c = answer(undefined, 'learned', 0)
    expect(c).toMatchObject({ stage: 0, due: 0 })
    c = answer(c, 'right', 10)
    expect(c).toMatchObject({ stage: 1, due: 10 + 4 * H, right: 1 })
    c = answer(c, 'right', 20) // not due yet: no promotion
    expect(c).toMatchObject({ stage: 1, due: 10 + 4 * H, right: 2 })
    c = answer(c, 'right', 5 * H)
    expect(c).toMatchObject({ stage: 2, due: 5 * H + INTERVALS[1] })
    c = answer(c, 'wrong', 6 * H)
    expect(c).toMatchObject({ stage: 0, due: 6 * H, wrong: 1, right: 3 })
  })

  it('puts a move you knew without being shown straight on the first rung', () => {
    expect(answer(undefined, 'right', 0)).toMatchObject({ stage: 1, due: INTERVALS[0] })
  })
})

describe('position practice', () => {
  const tree = '1. e4 e5 (1... c5 2. Nf3 d6 3. d4) 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 *'

  it('teaches a shared prefix once, then mixes replies before going deeper', () => {
    const deck = exercises(tree)
    expect(deck.map((i) => i.move.san)).toEqual(['e4', 'Nf3', 'Nf3', 'Bb5', 'd4', 'Ba4'])
    expect(deck[1].key).not.toBe(deck[2].key)
    const progress: Progress = {}
    const order: string[] = []
    const recent: Attempt[] = []
    for (let now = 1; now <= 6; now++) {
      const item = pickNext(deck, progress, now, recent)!
      order.push(item.move.san)
      progress[item.key] = answer(undefined, 'right', now)
      recent.unshift({ item, outcome: 'right' })
    }
    expect(order).toEqual(['e4', 'Nf3', 'Nf3', 'Bb5', 'd4', 'Ba4'])
    expect(pickNext(deck, progress, 7, recent)).toBeNull()
  })

  it('alternates variations at equal depth, keeping multiple book moves as distinct prompts', () => {
    const deck = exercises('1. e4 e5 (1... c5 2. c3) 2. Nf3 (2. Bc4) *')
    const progress = { [deck[0].key]: answer(undefined, 'right', 1), [deck[1].key]: answer(undefined, 'right', 2) }
    expect(pickNext(deck, progress, 3, [{ item: deck[1], outcome: 'right' }])?.move.san).toBe('c3')
    expect(deck[1].position).toBe(deck[2].position)
    expect(deck[1].key).not.toBe(deck[2].key)
  })

  it('uses a transposed continuation only once and attaches its real preceding position', () => {
    const deck = exercises(
      '1. d4 d5 2. c4 c6 3. Nc3 (3. Nf3 Nf6 4. e3 Bf5 5. Nc3) 3... Nf6 4. e3 Bf5 5. Nf3 e6 6. Nh4 *',
    )
    expect(deck.filter((i) => i.move.san === 'Nh4')).toHaveLength(1)
    expect(deck.every((i) => i.key === i.position.key + '|' + i.move.san)).toBe(true)
  })

  it('enforces a live depth cap for both sides and preserves deeper cards when restored', () => {
    const deck = exercises(tree)
    const last = deck.at(-1)!
    const progress = { [last.key]: answer(undefined, 'wrong', 1) }
    expect(atDepth(deck, 2)).toHaveLength(3)
    expect(pickNext(atDepth(deck, 2), progress, 2)).toBe(deck[0])
    expect(pickNext(atDepth(deck, null), progress, 2)).toBe(last)
    expect(atDepth(exercises(tree, { color: 'b' }), 1).map((i) => i.move.san)).toEqual(['e5', 'c5'])
  })

  it('limits prompts to selected chapters and keeps chapter metadata for shared moves', () => {
    const deck = exercises('[Event "A"]\n1.e4 e5 2.Nf3 *\n[Event "B"]\n1.e4 e6 2.d4 *', { chapters: [1] })
    expect(deck.map((i) => i.move.san)).toEqual(['e4', 'd4'])
    expect(deck.every((i) => i.chapter === 1)).toBe(true)
  })

  it.each([
    ['wrong', 2],
    ['learned', 3],
  ] as const)('leaves a gap after a %s answer', (outcome, gap) => {
    const deck = exercises(tree)
    const item = deck[0]
    const recent: Attempt[] = [{ item, outcome }]
    const progress: Progress = { [item.key]: answer(undefined, outcome, 1) }
    for (let i = 0; i < gap; i++) {
      const next = pickNext(deck, progress, 2 + i, recent)!
      expect(next.key).not.toBe(item.key)
      progress[next.key] = answer(undefined, 'right', 2 + i)
      recent.unshift({ item: next, outcome: 'right' })
    }
    expect(pickNext(deck, progress, 10, recent)).toBe(item)
  })

  it('shortens spacing for a single question and stops once it is recalled', () => {
    const deck = exercises('1. e4 *')
    const item = deck[0]
    const recent: Attempt[] = [{ item, outcome: 'learned' }]
    const progress = { [item.key]: answer(undefined, 'learned', 0) }
    expect(pickNext(deck, progress, 2, recent)).toBe(item)
    progress[item.key] = answer(progress[item.key], 'right', 3)
    expect(pickNext(deck, progress, 4, recent)).toBeNull()
    expect(pickNext(deck, progress, 4, recent, true)).toBe(item)
    expect(pickNext([], progress, 4, recent, true)).toBeNull()
  })

  it('prioritizes overdue cards before new ones and offers weak moves for extra practice', () => {
    const deck = exercises(tree)
    const progress: Progress = {}
    const right = (item: Exercise, now: number) => {
      progress[item.key] = answer(progress[item.key], 'right', now)
    }
    right(deck[1], 2)
    right(deck[2], 1)
    expect(pickNext(deck, progress, INTERVALS[0] + 20)).toBe(deck[2])
    for (const item of deck) {
      right(item, 4)
      if (item !== deck[3]) right(item, INTERVALS[0] + 5)
    }
    right(deck[3], INTERVALS[0] + 5)
    progress[deck[3].key].stage = 1
    expect(pickNext(deck, progress, INTERVALS[0] + 6, [], true)).toBe(deck[3])
    expect(pickNext(deck, progress, INTERVALS[0] + 6, [{ item: deck[3], outcome: 'right' }], true)).not.toBe(deck[3])
  })

  it('counts due dates per move and reads summaries from old backups', () => {
    const deck = exercises(tree)
    const progress = { [deck[0].key]: answer(undefined, 'learned', 0), [deck[1].key]: answer(undefined, 'right', 1) }
    const snapshot = summarize(deck, progress, 2)
    expect(countMoves(snapshot, 2)).toMatchObject({ total: 6, due: 1, fresh: 4, learned: 1, nextDue: 1 + INTERVALS[0] })
    expect(countMoves(snapshot, 1 + INTERVALS[0]).due).toBe(2)
    expect(
      countMoves(
        {
          savedAt: 0,
          lines: [
            [1, 0],
            [0, 1],
          ],
        },
        3,
      ),
    ).toMatchObject({ due: 1, fresh: 1 })
  })

  it('uses a weak known move to space a retry when there are no new moves left', () => {
    const deck = exercises('1.e4 e5 2.Nf3 Nc6 3.Bc4 *')
    const progress: Progress = {}
    for (const item of deck) progress[item.key] = answer(undefined, 'right', 1)
    progress[deck[2].key] = answer(progress[deck[2].key], 'wrong', 2)
    const recent: Attempt[] = [{ item: deck[2], outcome: 'wrong' }]
    expect(pickNext(deck, progress, 3, recent)).toBe(deck[0])
  })

  it('finishes both sample books with guided moves and independent recall', () => {
    for (const [index, sample] of SAMPLES.entries()) {
      const deck = exercises(sample.pgn, { color: index ? 'b' : 'w' })
      const progress: Progress = {}
      const recent: Attempt[] = []
      for (let i = 1; i <= deck.length * 2 + 3; i++) {
        const item = pickNext(deck, progress, i, recent)
        if (!item) break
        const outcome = progress[item.key] ? 'right' : 'learned'
        if (item.prerequisite) expect(progress[item.prerequisite]).toBeDefined()
        progress[item.key] = answer(progress[item.key], outcome, i)
        recent.unshift({ item, outcome })
        recent.length = Math.min(4, recent.length)
      }
      expect(pickNext(deck, progress, deck.length * 2 + 1, recent)).toBeNull()
      expect(deck.every(({ key }) => moveStatus(progress[key], 1000) === 'learned')).toBe(true)
    }
  })
})
