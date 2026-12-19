import { describe, expect, it } from 'vitest'
import {
  answer,
  inDays,
  INTERVALS,
  MAX_RETRY_GAP,
  MAX_STAGE,
  pickNext,
  type Attempt,
  type Progress,
  type ScheduleSettings,
} from '../src/practice/srs'
import { SAMPLES } from '../src/sample'
import { deckOf } from './books'

describe('review pace', () => {
  it.each([
    ['frequent', 0.5],
    ['standard', 1],
    ['relaxed', 2],
  ] as const)('scales each new interval at the %s pace, including the final stage', (reviewPace, scale) => {
    let card = answer(undefined, 'right', 123, undefined, { reviewPace })
    const days = (stage: number) => Math.max(1, Math.round(INTERVALS[stage - 1] * scale))
    expect(card.due).toBe(inDays(days(1), 123))
    for (let i = 1; i <= MAX_STAGE; i++) {
      const now = card.due
      card = answer(card, 'right', now, undefined, { reviewPace })
      expect(card.stage).toBe(Math.min(i + 1, MAX_STAGE))
      expect(card.due).toBe(inDays(days(card.stage), now))
    }
  })

  it('keeps an existing due date and stage until the next scheduled recall', () => {
    const initial = answer(undefined, 'right', 0)
    const pace = { reviewPace: 'frequent' } as const
    const early = answer(initial, 'right', 10, undefined, pace)
    expect(early).toMatchObject({ stage: 1, right: 2, due: inDays(1, 0) })
    expect(answer(early, 'right', early.due, undefined, pace).due).toBe(inDays(2, early.due))
    expect(initial).toEqual(answer(undefined, 'right', 0))
  })

  it('keeps immediate retries and the confused move when review intervals are doubled', () => {
    const pace = { reviewPace: 'relaxed' } as const
    const shown = answer(undefined, 'learned', 25, undefined, pace)
    expect(shown).toMatchObject({ stage: 0, due: 25 })
    const miss = answer(shown, 'wrong', 36, 'other', pace)
    expect(miss).toMatchObject({ stage: 0, due: 36, wrong: 1, confusedWith: 'other' })
    const recalled = answer(miss, 'right', 40, undefined, pace)
    expect(recalled.due).toBe(inDays(2, 40))
    expect(recalled.confusedWith).toBeUndefined()
  })

  it('brings moves back on a day, from 4 am, however late or early they were learned', () => {
    const due = (...time: [number, number, number, number, number]) => new Date(answer(undefined, 'right', new Date(...time).getTime()).due)
    expect(due(2026, 11, 19, 9, 30)).toEqual(new Date(2026, 11, 20, 4))
    expect(due(2026, 11, 19, 23, 59)).toEqual(new Date(2026, 11, 20, 4))
    // Past midnight it is still the evening before.
    expect(due(2026, 11, 20, 1, 0)).toEqual(new Date(2026, 11, 20, 4))
    expect(due(2026, 11, 31, 4, 0)).toEqual(new Date(2027, 0, 1, 4))
  })

  it('falls back to standard intervals for an unknown setting', () => {
    const invalid = { reviewPace: 'fast' } as unknown as ScheduleSettings
    expect(answer(undefined, 'right', 20, undefined, invalid)).toEqual(answer(undefined, 'right', 20))
  })
})

const all = deckOf(SAMPLES[0].pgn)

/** Count the other questions before the first move returns. */
function retryAfter(outcome: 'wrong' | 'learned', settings: ScheduleSettings, knownCount?: number) {
  const deck = knownCount == null ? all : all.slice(0, knownCount + 1)
  const first = deck[0]
  const recent: Attempt[] = [{ item: first, outcome }]
  const progress: Progress = { [first.key]: answer(undefined, outcome, 1) }
  if (knownCount != null) {
    for (const item of deck.slice(1)) progress[item.key] = answer(undefined, 'right', 0)
  }
  for (let i = 0; i <= MAX_RETRY_GAP; i++) {
    const next = pickNext(deck, progress, i + 2, recent, settings)
    if (next === first) return i
    if (!next) throw new Error('Session ended before the retry')
    const previous = progress[next.key]
    progress[next.key] = answer(previous, 'right', i + 2)
    if (previous) expect(progress[next.key].due).toBe(previous.due)
    recent.unshift({ item: next, outcome: 'right' })
  }
  throw new Error('Retry never returned')
}

describe('intervening questions', () => {
  it('applies miss and demonstration gaps independently, including immediate retries', () => {
    for (const gap of [0, 1, 4, MAX_RETRY_GAP]) {
      expect(retryAfter('wrong', { retryGap: gap, shownGap: 0 })).toBe(gap)
      expect(retryAfter('learned', { retryGap: 0, shownGap: gap })).toBe(gap)
    }
  })

  it('asks again at once when nothing else is due, never a move that isn’t', () => {
    const settings = { retryGap: MAX_RETRY_GAP, shownGap: 5 }
    expect(retryAfter('wrong', settings, 12)).toBe(0)
    expect(retryAfter('learned', settings, 0)).toBe(0)
  })

  it('defaults to two after a miss and three after a demonstration for missing or invalid settings', () => {
    for (const gap of [undefined, -1, 1.5, 11, NaN, Infinity, '1', null]) {
      const settings = { retryGap: gap, shownGap: gap } as ScheduleSettings
      expect(retryAfter('wrong', settings)).toBe(2)
      expect(retryAfter('learned', settings)).toBe(3)
    }
  })
})
