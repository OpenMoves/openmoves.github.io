import { describe, expect, it } from 'vitest'
import { follows, type Exercise, type LearnOrder } from '../src/practice/deck'
import { nextMove, nextPick, positionReplies, stillToAsk, type Place } from '../src/practice/nextUp'
import { answer, inDays, type Outcome, type Progress } from '../src/practice/srs'
import { SAMPLES } from '../src/sample'
import { DEFAULT_PRACTICE } from '../src/storage/slots'
import { deckOf, repertoire } from './books'
import type { Met } from '../src/practice/lines'

const TREE = '1.e4 e5 (1...c5 2.Nf3 d6 3.d4) 2.Nf3 Nc6 (2...d6 3.d4) 3.Bb5 a6 4.Ba4 *'
const now = Date.UTC(2026, 11, 19, 12)
const start = (): Place => ({ history: [], pick: { item: null } })
const name = ({ move }: Exercise) => `${move.moveNo}.${move.san}`

/** Answers every question as Learn does, until nothing is left. Moves to miss are missed the first time they are asked from memory. */
function learn(deck: Exercise[], learnOrder: LearnOrder | undefined, progress: Progress = {}, miss: string[] = []) {
  const settings = { ...DEFAULT_PRACTICE, learnOrder }
  const place = start()
  const asked: string[] = []
  const left = [...miss]
  for (let i = 0; i < deck.length * 6; i++) {
    const at = now + i
    place.pick = nextPick(deck, progress, place, settings, at, false)
    const { item } = place.pick
    if (!item) return { asked, progress }
    const isNew = !progress[item.key]
    if (isNew) place.learning = item.key
    const missed = !isNew && left.includes(name(item)) && left.splice(left.indexOf(name(item)), 1)
    const outcome: Outcome = isNew ? 'learned' : missed ? 'wrong' : 'right'
    asked.push(name(item) + (isNew ? '' : missed ? ' ✗' : ' ✓'))
    progress[item.key] = answer(progress[item.key], outcome, at)
    place.history = [{ item, outcome }, ...place.history]
  }
  throw new Error('It never ran out')
}

describe('line by line', () => {
  it('shows a line to its end, asks it from memory, then goes on from the last branch', () => {
    const expected = [
      '1.e4', '2.Nf3', '3.Bb5', '4.Ba4', '1.e4 ✓', '2.Nf3 ✓', '3.Bb5 ✓', '4.Ba4 ✓',
      '3.d4', '3.d4 ✓',
      '2.Nf3', '3.d4', '2.Nf3 ✓', '3.d4 ✓',
    ]
    expect(learn(deckOf(TREE, {}, 'lines'), 'lines').asked).toEqual(expected)
    // It is also what a repertoire without the setting gets.
    expect(learn(deckOf(TREE, {}, 'lines'), undefined).asked).toEqual(expected)
  })

  it('asks a missed move of the line again before the next line', () => {
    expect(learn(deckOf(TREE, {}, 'lines'), 'lines', {}, ['2.Nf3', '4.Ba4']).asked.slice(0, 12)).toEqual([
      '1.e4', '2.Nf3', '3.Bb5', '4.Ba4', '1.e4 ✓', '2.Nf3 ✗', '3.Bb5 ✓', '4.Ba4 ✗', '2.Nf3 ✓', '4.Ba4 ✓', '3.d4', '3.d4 ✓',
    ])
  })

  it('goes straight on along a line, but not into the next one', () => {
    const deck = deckOf(TREE, {}, 'lines')
    const [e4, nf3, bb5, , d4] = deck
    expect([follows(nf3, e4), follows(bb5, nf3), follows(bb5, e4), follows(d4, nf3), follows(e4, null)]).toEqual([true, true, false, true, false])
    expect(follows(d4, deck[3])).toBe(false)
  })
})

describe('most common', () => {
  it('follows what you meet most, then takes the next most common line anywhere', () => {
    const rep = repertoire(TREE)
    const at = (path: string[]) => path.reduce((p, san) => p.moves.find((m) => m.san === san)!.pos, rep.roots[0].pos).key
    const met: Met = new Map([
      [at([]), 100], [at(['e4', 'c5']), 60], [at(['e4', 'c5', 'Nf3', 'd6']), 20],
      [at(['e4', 'e5']), 40], [at(['e4', 'e5', 'Nf3', 'd6']), 30], [at(['e4', 'e5', 'Nf3', 'Nc6']), 5],
    ])
    const { asked } = learn(deckOf(TREE, { met }, 'common'), 'common')
    expect(asked.filter((move) => !move.includes(' '))).toEqual(['1.e4', '2.Nf3', '3.d4', '2.Nf3', '3.d4', '3.Bb5', '4.Ba4'])
    // Lines you never met come in the order of the file.
    expect(learn(deckOf(TREE, { met: new Map() }, 'common'), 'common').asked).toEqual(learn(deckOf(TREE, {}, 'lines'), 'lines').asked)
  })
})

describe('move by move', () => {
  it('answers every reply before going deeper, with each shown move asked a few questions later', () => {
    const { asked } = learn(deckOf(TREE), 'moves')
    expect(asked.filter((move) => !move.includes(' '))).toEqual(['1.e4', '2.Nf3', '2.Nf3', '3.Bb5', '3.d4', '3.d4', '4.Ba4'])
    expect(asked.indexOf('1.e4 ✓')).toBe(4)
  })
})

describe('in any order', () => {
  it.each(['lines', 'common', 'moves'] as const)('teaches a whole book, %s, until every move was remembered', (order) => {
    const deck = deckOf(SAMPLES[0].pgn, {}, order)
    const missed = deck.slice(3, 9).map(name)
    const { asked, progress } = learn(deck, order, {}, missed)
    expect(deck.length).toBeGreaterThan(20)
    expect(asked.filter((move) => !move.includes(' '))).toHaveLength(deck.length)
    expect(asked).toHaveLength(2 * deck.length + missed.length)
    expect(deck.every(({ key }) => progress[key].stage === 1 && progress[key].due === inDays(1, now))).toBe(true)
  })

  it.each(['lines', 'moves'] as const)('asks what is due first, and a miss again until it is right, %s', (order) => {
    const deck = deckOf(TREE, {}, order)
    const due = { ...answer(undefined, 'right', now - 5 * 86_400_000), due: now - 1 }
    const progress: Progress = Object.fromEntries(deck.filter((item) => item.move.moveNo < 3).map(({ key }) => [key, due]))
    const { asked } = learn(deck, order, progress, ['2.Nf3', '2.Nf3', '2.Nf3'])
    expect(asked.slice(0, 3).map((move) => move.slice(0, -2)).sort()).toEqual(['1.e4', '2.Nf3', '2.Nf3'])
    expect(asked.filter((move) => move === '2.Nf3 ✗')).toHaveLength(3)
    expect(asked.filter((move) => move === '2.Nf3 ✓')).toHaveLength(2)
  })

  it('stays due after the moves of the position were shown, however well it was known', () => {
    const card = { stage: 3, due: now - 1, right: 3, wrong: 0, last: 1 }
    expect(answer(card, 'learned', now)).toEqual({ ...card, last: now })
  })

  it('has nothing to ask in an empty selection, or once nothing is due', () => {
    expect(nextPick([], {}, start(), DEFAULT_PRACTICE, now)).toEqual({ item: null })
    const deck = deckOf(TREE, {}, 'lines')
    const { progress } = learn(deck, 'lines')
    expect(nextMove(deck, progress, start(), DEFAULT_PRACTICE, now + 99)).toBeNull()
    expect(stillToAsk(deck, progress, now + 99).size).toBe(0)
    expect(stillToAsk(deck, progress, inDays(1, now)).size).toBe(deck.length)
  })

  it('compares a familiar lookalike without asking it before it is due', () => {
    const [, missed, known] = deckOf('1.e4 e5 (1...e6 2.d4) 2.Nf3 *')
    const deck = [missed, known]
    const progress = { [known.key]: answer(undefined, 'right', now - 20), [missed.key]: answer(undefined, 'wrong', now - 10, known.key) }
    expect(nextPick(deck, progress, start(), DEFAULT_PRACTICE, now, false)).toEqual({ item: missed, compareWith: known })
    expect(nextPick(deck, progress, start(), { ...DEFAULT_PRACTICE, comparePositions: false }, now, false)).toEqual({ item: missed })
  })
})

it('offers every prepared reply to one position, each from its own chapter', () => {
  const rep = repertoire('1.e4 e5 2.Nf3 *\n[Event "Other"]\n1.e4 e5 2.Nc3 *')
  expect(positionReplies(rep.positions[2].moves).map((r) => [r.move.san, r.chapter, r.position.id])).toEqual([
    ['Nf3', 0, 2],
    ['Nc3', 1, 2],
  ])
})
