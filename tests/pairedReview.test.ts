import { describe, expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { buildDeck } from '../src/practice/deck'
import { buildLines } from '../src/practice/lines'
import {
  isPaired,
  keepReviewPick,
  pairedReview,
  withinComparisonLimit,
  type ReviewPick,
} from '../src/practice/pairedReview'
import { answer, pickNext, type Attempt, type Progress } from '../src/practice/srs'
import { buildRepertoire } from '../src/repertoire'

function exercises(pgn = '1.e4 e5 (1...e6 2.d4) 2.Nf3 *') {
  const rep = buildRepertoire(parsePgn(pgn).games)
  return buildDeck(buildLines(rep, { color: 'w', maxMove: null, chapters: null }), null)
}

const deck = exercises()
const [root, missed, known] = deck
const progress: Progress = {
  [root.key]: answer(undefined, 'right', 10),
  [known.key]: answer(undefined, 'right', 20),
  [missed.key]: answer(undefined, 'wrong', 30, known.key),
}

describe('paired reviews', () => {
  it('keeps a live question when another chapter is toggled, dropping only unavailable comparisons', () => {
    const next = deck.map((p) => ({ ...p }))
    const pick = { item: missed, pending: { first: missed, second: known } }
    const kept = keepReviewPick(next, pick)!
    expect(kept.item).toBe(next[1])
    expect(kept.pending?.first).toBe(next[1])
    expect(kept.pending?.second).toBe(next[2])
    expect(keepReviewPick(next.slice(0, 2), pick)?.pending).toBeUndefined()
    expect(keepReviewPick(next.slice(0, 2), { item: missed, compareWith: known })?.compareWith).toBeUndefined()
    expect(keepReviewPick([root], pick)).toBeNull()
  })

  it('does not keep a warm-up when a chapter filter changes the route to the same decision', () => {
    const rep = buildRepertoire(
      parsePgn('[Event "A"]\n1.Nf3 d5 2.d4 Nf6 3.c4 *\n[Event "B"]\n1.d4 Nf6 2.Nf3 d5 3.c4 *').games,
    )
    const chapter = (n: number) => buildDeck(buildLines(rep, { color: 'w', maxMove: null, chapters: [n] }), [n])
    const item = chapter(0).find((p) => p.move.san === 'c4')!
    const other = chapter(1)
    expect(other.some((p) => p.key === item.key)).toBe(true)
    expect(keepReviewPick(other, { item })).toBeNull()
  })

  it.each([false, true])('mixes in one unrelated prompt and then compares both answers (swap %s)', (swap) => {
    const first = pairedReview(deck, progress, missed, { item: root }, swap)
    expect(first.item).toBe(swap ? known : missed)
    expect(isPaired(first)).toBe(true)
    expect(first.compareWith).toBeUndefined()
    const between = pairedReview(deck, progress, root, first, false)
    expect(between.item).toBe(root)
    expect(isPaired(between)).toBe(false)
    const last = pairedReview(deck, progress, null, between, false)
    expect(isPaired(last)).toBe(true)
    expect(last.item).toBe(swap ? missed : known)
    expect(last.compareWith).toBe(first.item)
    expect(last.pending).toBeUndefined()
  })

  it('honours manual starts, even after restoring a missed move from storage', () => {
    const first = pairedReview(deck, JSON.parse(JSON.stringify(progress)), missed, null, true)
    expect(first.item).toBe(missed)
    const last = pairedReview(deck, progress, known, first, false)
    expect(last).toEqual({ item: known, compareWith: missed })
  })

  it('uses a naturally scheduled lookalike and leaves its next due date unchanged on early recall', () => {
    const first = pairedReview(deck, progress, known, { item: missed }, true)
    expect(first.item).toBe(known)
    const recalled = answer(progress[known.key], 'right', 100)
    expect(recalled.due).toBe(progress[known.key].due)
    expect(recalled.stage).toBe(progress[known.key].stage)
    const last = pairedReview(deck, progress, missed, first, false)
    expect(last).toEqual({ item: missed, compareWith: known })
    const complete = { ...progress, [missed.key]: answer(progress[missed.key], 'right', 110) }
    expect(complete[missed.key].confusedWith).toBeUndefined()
    expect(pickNext(deck, complete, 120)).toBeNull()
    expect(pairedReview(deck, complete, null, last, false)).toEqual({ item: null })
  })

  it('keeps real misses due but does not continually re-pair a difficult position', () => {
    const first = pairedReview(deck, progress, missed, { item: missed }, false)
    expect(first.item).toBe(known)
    const retry = answer(progress[missed.key], 'wrong', 40)
    expect(retry).toMatchObject({ wrong: 2, due: 40 })
    expect(retry.confusedWith).toBeUndefined()
  })

  it('discards the pair when a depth or chapter change hides either move', () => {
    const first = pairedReview(deck, progress, missed, null, false)
    expect(pairedReview([root, missed], progress, root, first, true)).toEqual({ item: root })
    expect(pairedReview([root, missed], progress, missed, null, true)).toEqual({ item: missed })
    expect(pairedReview([root, known], progress, known, null, true)).toEqual({ item: known })
  })

  it('rechecks the saved pair if a new PGN now accepts both moves', () => {
    const revised = exercises('1.e4 e5 (1...e6 2.d4) 2.Nf3 (2.d4) *')
    const item = revised.find((p) => p.key === missed.key)!
    expect(pairedReview(revised, progress, item, null, false)).toEqual({ item })
  })
})

describe('move-order comparisons', () => {
  const cards = exercises('1.d4 d5 2.c4 e6 (2...dxc4 3.Nf3) 3.Nf3 dxc4 4.e3 *')
  const earlier = cards.find((p) => p.move.san === 'Nf3' && p.line.moves[p.ply - 1].san === 'dxc4')!
  const later = cards.find((p) => p.move.san === 'e3')!
  const saved: Progress = {
    [earlier.key]: answer(undefined, 'wrong', 30, later.key),
    [later.key]: answer(undefined, 'right', 20),
  }
  const enabled = { compareMoveOrders: true }

  it.each([
    ['3.Nf3', earlier, later],
    ['4.e3', later, earlier],
  ] as const)('filters a restored pair starting at %s unless enabled', (_, first, second) => {
    const restored: Progress = JSON.parse(JSON.stringify(saved))
    expect(pairedReview(cards, restored, first, null, false)).toEqual({ item: first })
    const pick = pairedReview(cards, restored, first, null, false, 4, [], enabled)
    expect(pick.pending?.first).toBe(first)
    expect(pick.pending?.second).toBe(second)
    expect(pairedReview(cards, restored, second, pick, false, 4, [], enabled)).toEqual({
      item: second,
      compareWith: first,
    })
  })

  it('rechecks the move-order setting and square limit before displaying a comparison', () => {
    expect(withinComparisonLimit(earlier, later, 4)).toBe(false)
    expect(withinComparisonLimit(later, earlier, 4, true)).toBe(true)
    expect(withinComparisonLimit(earlier, later, 2, true)).toBe(false)
    expect(withinComparisonLimit(later, earlier, 6, false)).toBe(false)
  })

  it('drops a pending move-order pair when disabled, without skipping a scheduled question', () => {
    const first = pairedReview(cards, saved, earlier, null, false, 4, [], enabled)
    const between = pairedReview(cards, saved, cards[0], first, false, 4, [], enabled)
    expect(between.pending?.second).toBe(later)
    const disabled = { compareMoveOrders: false }
    expect(pairedReview(cards, saved, cards[0], first, false, 4, [], disabled)).toEqual({ item: cards[0] })
    expect(pairedReview(cards, saved, later, between, false, 4, [], disabled)).toEqual({ item: later })
    expect(pairedReview(cards, saved, null, between, false)).toEqual({ item: null })
  })
})

describe('live review settings', () => {
  const cards = exercises(
    '1.e4 e5 (1...c5 2.d4 cxd4 3.c3 dxc3 4.Nxc3 d6 5.Nf3) 2.Nf3 Nc6 3.Bc4 Nf6 4.d3 d6 5.O-O Be7 6.Nc3 O-O 7.Be3 *',
  )
  const [start, error, similar] = cards
  const before: Progress = {
    [start.key]: answer(undefined, 'right', 1),
    [similar.key]: answer(undefined, 'right', 0),
    [error.key]: answer(undefined, 'wrong', 30, similar.key),
  }

  it('does not pull a missed move forward when the other card comes up first', () => {
    const settings = { retryGap: 10 }
    const progress = { ...before }
    const recent: Attempt[] = [{ item: error, outcome: 'wrong' }]
    let previous: ReviewPick = { item: error }
    const now = progress[similar.key].due
    for (let i = 0; i <= settings.retryGap; i++) {
      const next = pickNext(cards, progress, now + i, recent, false, settings)
      const pick = pairedReview(cards, progress, next, previous, false, 4, recent, settings)
      if (i === 0) expect(pick.item).toBe(similar)
      if (i === settings.retryGap) {
        expect(pick.item).toBe(error)
        expect(pick.pending?.second).toBe(similar)
        break
      }
      const item = pick.item!
      expect(item).not.toBe(error)
      progress[item.key] = answer(progress[item.key], 'right', now + i)
      recent.unshift({ item, outcome: 'right' })
      previous = pick
    }
  })

  it('respects a recently demonstrated partner even when the random order favors it', () => {
    const progress = { ...before, [similar.key]: answer(undefined, 'learned', 35) }
    const recent: Attempt[] = [{ item: similar, outcome: 'learned' }]
    const pick = pairedReview(cards, progress, error, { item: start }, true, 4, recent, { shownGap: 5 })
    expect(pick).toEqual({ item: error })
  })

  it('allows a short pair when no other questions are available', () => {
    const tiny = [error, similar]
    const settings = { retryGap: 10 }
    const recent: Attempt[] = [{ item: error, outcome: 'wrong' }]
    const first = pairedReview(tiny, before, similar, { item: error }, false, 4, recent, settings)
    expect(first.pending?.second).toBe(error)
    recent.unshift({ item: similar, outcome: 'right' })
    expect(pairedReview(tiny, before, error, first, false, 4, recent, settings)).toEqual({
      item: error,
      compareWith: similar,
    })
  })

  it('rechecks a longer retry gap while the second question is pending', () => {
    const recent: Attempt[] = [{ item: error, outcome: 'wrong' }]
    const first = pairedReview(cards, before, similar, { item: error }, false, 4, recent)
    expect(first.pending?.second).toBe(error)
    recent.unshift({ item: similar, outcome: 'right' })
    expect(pairedReview(cards, before, start, first, false, 4, recent, { retryGap: 10 })).toEqual({ item: start })
  })

  it('drops a pending or displayed comparison when the player narrows the distance', () => {
    expect(withinComparisonLimit(error, similar)).toBe(true)
    expect(withinComparisonLimit(error, similar, 2)).toBe(false)
    const first = pairedReview(cards, before, error, null, false, 4)
    const between = pairedReview(cards, before, start, first, false, 4)
    expect(between.pending?.second).toBe(similar)
    expect(pairedReview(cards, before, start, first, false, 2)).toEqual({ item: start })
    expect(pairedReview(cards, before, null, between, false, 2)).toEqual({ item: null })
  })
})
