import { afterEach, describe, expect, it, vi } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { buildDeck, type Exercise } from '../src/practice/deck'
import { buildLines } from '../src/practice/lines'
import type { ReviewPick } from '../src/practice/pairedReview'
import { moreReview, nextInSession, positionSession, reviewFinished, sessionChoices, sessionProgress, type Session } from '../src/practice/session'
import { answer, type Attempt, type Outcome, type Progress } from '../src/practice/srs'
import { buildRepertoire } from '../src/repertoire'
import { SAMPLES } from '../src/sample'
import { DEFAULT_PRACTICE } from '../src/storage/slots'

function deckFor(pgn: string, color: 'w' | 'b' = 'w') {
  const rep = buildRepertoire(parsePgn(pgn).games)
  return buildDeck(buildLines(rep, { color, maxMove: null, chapters: null }), null)
}

const deck = deckFor(SAMPLES[0].pgn)
const now = 100

function run(
  session: Session,
  progress: Progress,
  outcome: Outcome,
  active: Exercise[] = deck,
  settings = DEFAULT_PRACTICE,
) {
  const history: Attempt[] = []
  let pick: ReviewPick | null = null
  while (history.length <= session.items.length * 2) {
    pick = nextInSession(session, active, progress, history, pick, settings, now)
    const { item } = pick
    if (!item) return history.reverse().map((a) => a.item)
    const result = outcome === 'learned' && progress[item.key] ? 'right' : outcome
    progress[item.key] = answer(progress[item.key], result, now)
    history.unshift({ item, outcome: result })
  }
  throw new Error('Unbounded session')
}

describe('session boundaries', () => {
  it('offers one direct position with every prepared reply even with all chapters filtered out', () => {
    const rep = buildRepertoire(parsePgn('1.e4 e5 2.Nf3 *\n[Event "Other"]\n1.e4 e5 2.Nc3 *').games)
    const session = positionSession(rep.positions[2].moves)
    expect(session.startOverride).toBe('skip')
    expect(session.items).toHaveLength(1)
    expect(session.replies?.map((r) => [r.move.san, r.chapter, r.position.id])).toEqual([
      ['Nf3', 0, 2],
      ['Nc3', 1, 2],
    ])
    const settings = { ...DEFAULT_PRACTICE, maxMove: 1, chapters: [] }
    const pick = nextInSession(session, [], {}, [], null, settings, now)
    expect(pick.item).toBe(session.items[0])
    const attempt: Attempt = { item: pick.item!, outcome: 'right' }
    expect(nextInSession(session, [], {}, [attempt], pick, settings, now).item).toBeNull()
  })

  it.each(['right', 'wrong'] as const)('finishes Review 1 after a %s answer even with 69 unseen moves', (result) => {
    const progress = { [deck[0].key]: answer(undefined, 'learned', 0) }
    const [review, learn] = sessionChoices(deck, progress, now)
    expect(review.label).toBe('Review 1 move')
    expect(learn.label).toBe(`Learn ${deck.length - 1} new moves`)
    expect(run(review.session, progress, result)).toEqual([deck[0]])
    expect(Object.keys(progress)).toEqual([deck[0].key])
    expect(sessionChoices(deck, progress, now)[0].session.mode).toBe(result === 'wrong' ? 'review' : 'learn')
  })

  it('reserves a finite review batch, including when everything is missed or more becomes due', () => {
    const progress: Progress = {}
    for (const item of deck.slice(0, 18)) progress[item.key] = answer(undefined, 'wrong', 10)
    const [{ session, label }] = sessionChoices(deck, progress, now)
    expect(label).toBe('Review 10 of 18 moves')
    progress[deck[19].key] = answer(undefined, 'wrong', 0)
    const attempts = run(session, progress, 'wrong')
    expect(attempts).toHaveLength(10)
    expect(new Set(attempts)).toEqual(new Set(deck.slice(0, 10)))
  })

  it.each(['right', 'learned', 'wrong'] as const)('continues through the entire selection with bounded retries when %s', (result) => {
    const progress: Progress = {}
    const [{ session }] = sessionChoices(deck, progress, now)
    const items = run(session, progress, result)
    expect(deck.length).toBeGreaterThan(5)
    expect(new Set(items)).toEqual(new Set(deck))
    expect(items).toHaveLength(result === 'right' ? deck.length : 2 * deck.length)
    for (const item of session.items) expect(items.filter((i) => i === item).length).toBeLessThanOrEqual(2)
    expect(Object.keys(progress)).toHaveLength(deck.length)
    expect(sessionChoices(deck, progress, now).map(c => c.session.mode)).toEqual([result === 'wrong' ? 'review' : 'extra'])
  })

  it.each(['w', 'b'] as const)('preserves spacing across five and resumes only unseen moves for %s', color => {
    const active = deckFor('1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 Nf6 5.O-O Be7 6.Re1 b5 7.Bb3 d6 8.c3 O-O *', color)
    const progress: Progress = {}
    const [{ session }] = sessionChoices(active, progress, now)
    const attempts = run(session, progress, 'learned', active, { ...DEFAULT_PRACTICE, shownGap: 6 })
    expect(attempts.slice(0, 7)).toEqual(active.slice(0, 7))
    expect(attempts[7]).toBe(active[0])
    expect(attempts).toHaveLength(16)
    const some = Object.fromEntries(active.slice(0, 5).map(i => [i.key, answer(undefined, 'wrong', now)]))
    const [review, learn] = sessionChoices(active, some, now)
    expect(learn.session.items).toEqual(active.slice(5))
    expect(run(learn.session, some, 'right', active)).toEqual(active.slice(5))
    expect(run(review.session, some, 'wrong', active)).toHaveLength(5)
  })

  it('stops after the retry in a one-move selection and leaves further misses due', () => {
    const active = deck.slice(0, 1)
    const progress: Progress = {}
    const [{ session }] = sessionChoices(active, progress, now)
    expect(run(session, progress, 'wrong', active)).toEqual([active[0], active[0]])
    expect(sessionChoices(active, progress, now).map(c => c.label)).toEqual(['Review 1 move'])
  })

  it('respects retry preferences and never pulls in a review while learning', () => {
    const progress = { [deck[0].key]: answer(undefined, 'wrong', 0) }
    const [, learn] = sessionChoices(deck, progress, now)
    const items = run(learn.session, progress, 'learned', deck, { ...DEFAULT_PRACTICE, shownGap: 1 })
    expect(items[0]).toBe(items[2])
    expect(items).not.toContain(deck[0])
  })

  it('distinguishes practicing every new target from finishing the last retry', () => {
    const [item] = deck
    const session: Session = { mode: 'learn', items: [item] }
    const first: Attempt = { item, outcome: 'learned' }
    const pending = sessionProgress(session, [first])
    expect(pending.completed).toBe(1)
    expect(pending.retries.size).toBe(1)
    const done = sessionProgress(session, [{ item, outcome: 'wrong' }, first])
    expect(done.completed).toBe(1)
    expect(done.retries.size).toBe(0)
    expect(done.stats).toEqual({ learned: 1, wrong: 1, right: 0 })
  })

  it('finishes targeted and extra practice without extending or advancing early dates', () => {
    const target: Session = { mode: 'target', items: [deck[12]], startOverride: 'skip' }
    expect(run(target, {}, 'learned')).toEqual(target.items)
    const progress = Object.fromEntries(deck.map((item) => [item.key, answer(undefined, 'right', 1)]))
    const [{ session }] = sessionChoices(deck, progress, now)
    expect(session.mode).toBe('extra')
    const due = progress[deck[0].key].due
    expect(run(session, progress, 'right')).toHaveLength(10)
    expect(progress[deck[0].key].due).toBe(due)
    expect(sessionChoices([], {}, now)).toEqual([])
  })

  it('uses only the selected targets still in scope when changing chapters or depth', () => {
    const [{ session }] = sessionChoices(deck, {}, now)
    expect(run(session, {}, 'right', [deck[0], deck[15]])).toEqual([deck[0], deck[15]])
    expect(run(session, {}, 'right', [])).toEqual([])
  })

  it('compares a familiar lookalike without adding a question outside the batch', () => {
    const active = deckFor('1.e4 e5 (1...e6 2.d4) 2.Nf3 *')
    const [, missed, known] = active
    const progress = {
      [known.key]: answer(undefined, 'right', 20),
      [missed.key]: answer(undefined, 'wrong', 30, known.key),
    }
    const [{ session }] = sessionChoices(active, progress, now)
    expect(nextInSession(session, active, progress, [], null, DEFAULT_PRACTICE, now)).toEqual({
      item: missed,
      compareWith: known,
    })
    expect(run(session, progress, 'right', active)).toEqual([missed])
  })
})

// Study has no "Review complete" page: a review that runs out goes on with moves due now that it
// hasn't asked yet, or returns to the repertoire's page with a short status.
describe('review without a finish page', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  /** Answers every question of a review with `outcome`, continuing as the Trainer does, until it
   * runs out. Returns every move asked, in order. */
  function review(active: Exercise[], progress: Progress, outcome: Outcome, at: number) {
    const [first] = sessionChoices(active, progress, at)
    expect(first.session.mode).toBe('review')
    let session = first.session
    const history: Attempt[] = []
    let pick: ReviewPick | null = null
    for (let guard = 0; guard < active.length * 3; guard++) {
      pick = nextInSession(session, active, progress, history, pick, DEFAULT_PRACTICE, at)
      if (!pick.item) {
        const more = moreReview(active, progress, at, new Set(history.map((a) => a.item.key)))
        if (!more.length) return { asked: history.reverse().map((a) => a.item), session, history }
        session = { ...session, items: [...session.items, ...more] }
        continue
      }
      progress[pick.item.key] = answer(progress[pick.item.key], outcome, at)
      history.unshift({ item: pick.item, outcome })
    }
    throw new Error('The review never ran out')
  }

  const at = Date.UTC(2026, 11, 17, 12)
  /** Every move of the deck learned a day ago and due now, except `fresh` new ones. */
  function dueProgress(active: Exercise[], fresh = 0) {
    const progress: Progress = {}
    for (const item of active.slice(fresh)) progress[item.key] = { ...answer(undefined, 'right', at - 86_400_000), due: at - 1000 }
    return progress
  }

  it('continues a backlog past ten moves and asks each due move once', () => {
    const due = new Set(deck.slice(5).map((item) => item.key))
    expect(due.size).toBeGreaterThan(10)
    const { asked } = review(deck, dueProgress(deck, 5), 'right', at)
    expect(asked.map((item) => item.key).sort()).toEqual([...due].sort())
  })

  it('never asks a missed move again in the same review, so misses cannot loop', () => {
    const progress = dueProgress(deck, 5)
    const { asked } = review(deck, progress, 'wrong', at)
    expect(new Set(asked.map((item) => item.key)).size).toBe(asked.length)
    // Missed moves stay due for a later review.
    expect(sessionChoices(deck, progress, at)[0].session.mode).toBe('review')
    expect(moreReview(deck, progress, at, new Set(asked.map((item) => item.key)))).toEqual([])
  })

  it('continues only with due moves, never with new ones, most urgent first', () => {
    const [a, b, c, d] = deck
    const progress: Progress = {
      [a.key]: { ...answer(undefined, 'right', at - 5000), due: at - 10 },
      [b.key]: answer(undefined, 'wrong', at - 20),
      [c.key]: { ...answer(undefined, 'right', at), due: at + 1000 },
    }
    expect(moreReview(deck, progress, at, new Set())).toEqual([b, a])
    expect(moreReview(deck, progress, at, new Set([b.key]))).toEqual([a])
    expect(moreReview(deck, progress, at, new Set([a.key, b.key]))).toEqual([])
    expect(moreReview(deck, progress, at, new Set()).includes(d)).toBe(false)
  })

  it('says when the next review is after recalling the last due move', () => {
    vi.useFakeTimers()
    vi.setSystemTime(at)
    const [a, b] = deck
    const progress: Progress = { [a.key]: { ...answer(undefined, 'right', at - 86_400_000), due: at - 1 } }
    const { session, history } = review([a, b], progress, 'right', at)
    expect(reviewFinished(session, history, [a, b], progress, at)).toBe('Review finished. Next review tomorrow.')
  })

  it('says how many missed moves are due again', () => {
    vi.useFakeTimers()
    vi.setSystemTime(at)
    const one = dueProgress(deck.slice(0, 1))
    const first = review(deck.slice(0, 1), one, 'wrong', at)
    expect(reviewFinished(first.session, first.history, deck.slice(0, 1), one, at)).toBe('Review finished. 1 missed move is due again.')
    const two = dueProgress(deck.slice(0, 2))
    const second = review(deck.slice(0, 2), two, 'wrong', at)
    expect(reviewFinished(second.session, second.history, deck.slice(0, 2), two, at)).toBe('Review finished. 2 missed moves are due again.')
  })

  it('says when the selection no longer has the moves left to review', () => {
    const [a, b] = deck
    const progress = dueProgress([a, b])
    const session: Session = { mode: 'review', items: [a, b] }
    const history: Attempt[] = [{ item: a, outcome: 'right' }]
    progress[a.key] = answer(progress[a.key], 'right', at)
    // b left the selection (another chapter or depth) before it was asked.
    expect(nextInSession(session, [a], progress, history, null, DEFAULT_PRACTICE, at).item).toBeNull()
    expect(moreReview([a], progress, at, new Set([a.key]))).toEqual([])
    expect(reviewFinished(session, history, [a], progress, at)).toBe('No more reviews in this selection.')
  })

  it('says only that the review finished when nothing is scheduled', () => {
    const [a] = deck
    expect(reviewFinished({ mode: 'review', items: [a] }, [{ item: a, outcome: 'right' }], [a], {}, at)).toBe('Review finished.')
  })
})
