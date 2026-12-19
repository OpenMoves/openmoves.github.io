// Open /tests/studyReview.html on the Vite dev server through the CDP driver (tests/drivers/cdp-run.mjs
// with trusted keys), in a throwaway browser profile only. The app runs on a test-only IndexedDB
// database (its open request is redirected before any app module loads). Synthetic repertoires
// and progress only.
//
// Study has no "Review complete" page. A review that runs out goes on with the moves due now that
// it hasn't asked yet, and otherwise returns to the repertoire's page with a short status. Covers
// a recall and a miss of the only due move (White and Black), a backlog of more than ten, an empty
// queue, a failed save and its retry, ending a session, and leaving through the navigation.
// ?flows=A,B,… runs some of them.

import { Chess } from 'chess.js'
import type { Exercise } from '../src/practice/deck'
import { sessionChoices } from '../src/practice/session'
import { summarize, type MoveCard, type Progress } from '../src/practice/srs'
import { uciOf } from '../src/repertoire'
import { slotKey } from '../src/storage/keys'
import { button, check, driver, findButton, frame, openApp, press, report, sleep as pause, snap, square, tap, waitFor } from './pageKit'
import { deckOf } from './books'

const params = new URLSearchParams(location.search)
const flows = new Set((params.get('flows') ?? 'A,B,C,D,E,F,G,H').split(','))
const metrics: Record<string, unknown> = { flows: [...flows], viewport: [innerWidth, innerHeight] }
driver.__metrics = metrics
const log = (flow: string, value: unknown) => {
  metrics[flow] = value
  console.info(flow + ' ' + JSON.stringify(value))
}

const WHITE = [
  '[Event "Ruy"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O 9. h3 *',
  '[Event "Sicilian"]\n\n1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 *',
  '[Event "French"]\n\n1. e4 e6 2. d4 d5 3. Nc3 *',
].join('\n\n') + '\n'
const BLACK = [
  '[Event "Open"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *',
  '[Event "Queen pawn"]\n\n1. d4 d5 2. c4 e6 *',
].join('\n\n') + '\n'
const W = { color: 'w', id: 'feed0000000000a1' } as const
const B = { color: 'b', id: 'feed0000000000b1' } as const

// ---- synthetic write failures for one key ------------------------------------------------------

let failKey: string | null = null
let failures = 0
const realPut = IDBObjectStore.prototype.put
IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
  if (failKey !== null && key === failKey) {
    failures++
    throw new DOMException('Synthetic progress write failure', 'UnknownError')
  }
  return realPut.call(this, value, key)
} as typeof IDBObjectStore.prototype.put

// ---- no finish page, ever ------------------------------------------------------------------------

const banned: string[] = []
new MutationObserver(() => {
  const text = document.querySelector('#root')?.textContent ?? ''
  for (const words of ['Review complete', 'Selection changed']) if (text.includes(words) && !banned.includes(words)) banned.push(words)
}).observe(document.documentElement, { childList: true, subtree: true, characterData: true })

// ---- the board -----------------------------------------------------------------------------------

const fenKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ')

function movesByPosition(deck: Exercise[]) {
  const map = new Map<string, string[]>()
  for (const item of deck) {
    const key = fenKey(item.position.fen)
    map.set(key, [...new Set([...(map.get(key) ?? []), uciOf(item.move)!])])
  }
  return map
}

const pathText = () => document.querySelector('.drill-path span')?.textContent?.trim() ?? ''

function currentFen() {
  const chess = new Chess()
  const text = pathText()
  if (text && text !== 'Starting position') {
    for (const token of text.split(/\s+/)) {
      const san = token.replace(/^\d+(\.|…)/, '')
      if (san) chess.move(san)
    }
  }
  return chess.fen()
}

const nextButton = () => findButton(/^Next →$/) ?? findButton(/^Compare positions →$/)

function questionReady() {
  return !!document.querySelector('.trainer .drill-board cg-board') && !document.querySelector('.replay-progress') &&
    !nextButton() && !!document.querySelector('.trainer .drill-task h1')
}

/** Plays the repertoire's move in the position on the board until the trainer accepts it. */
async function playExpected(color: 'w' | 'b', map: Map<string, string[]>) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await waitFor(questionReady, () => 'The trainer did not get ready: ' + document.querySelector('.trainer')?.textContent?.slice(0, 200))
    const options = map.get(fenKey(currentFen()))
    check(options?.length, 'No repertoire move after ' + pathText())
    const uci = options[0]
    document.querySelector('.drill-board')!.scrollIntoView({ block: 'center' })
    await frame()
    await tap(...square(uci.slice(0, 2), color))
    await tap(...square(uci.slice(2, 4), color))
    try {
      await waitFor(() => nextButton(), 'not accepted', 2500)
      return uci
    } catch {
      // A tap during an animation is ignored. Try again.
    }
  }
  throw new Error('Could not play the move on the board after ' + pathText())
}

/** Asks to see the move (a miss), then plays it. */
async function missExpected(color: 'w' | 'b', map: Map<string, string[]>) {
  await waitFor(questionReady, 'The trainer did not get ready')
  button('Show move').click()
  return playExpected(color, map)
}

async function next(how: 'click' | 'key') {
  const found = await waitFor(() => nextButton(), 'Missing Next')
  if (how === 'click') found.click()
  else await press('ArrowRight')
}

const onOverview = () => !!document.querySelector('.practice-setup') && !document.querySelector('.trainer')
const notice = () => document.querySelector('.practice-setup p[role="status"][tabindex="-1"]')?.textContent?.trim() ?? ''
const stats = () => document.querySelector('.drill-stats h2')?.textContent?.replace(/\s+/g, ' ').trim() ?? ''
const NEXT_REVIEW = /^Review finished\. Next review (in \d+ hours|tomorrow)\.$/

// ---- the run ---------------------------------------------------------------------------------------

async function run() {
  // Seeding goes through a second connection, while the app shows the library.
  const { slots, kv } = await openApp('openmoves-study-review-test-')
  const settings = { ...slots.DEFAULT_PRACTICE, replayScope: 'skip', sound: false, comparePositions: false, autoNext: false } as const
  await slots.saveFile(kv, 'practice', W, 'White.pgn', WHITE)
  await slots.saveFile(kv, 'practice', B, 'Black.pgn', BLACK)
  await slots.saveSettings(kv, W, settings)
  await slots.saveSettings(kv, B, settings)

  const decks = { w: deckOf(WHITE, { color: 'w' }), b: deckOf(BLACK, { color: 'b' }) }
  const maps = { w: movesByPosition(decks.w), b: movesByPosition(decks.b) }
  // Moves that are one card each (a shared first move could be several deck entries).
  const single = (deck: Exercise[]) => deck.filter((item) => deck.filter((other) => other.key === item.key).length === 1)
  metrics.decks = { w: [decks.w.length, new Set(decks.w.map((i) => i.key)).size], b: [decks.b.length, new Set(decks.b.map((i) => i.key)).size] }

  const DAY = 86_400_000
  const card = (stage: number, due: number): MoveCard => ({ stage, due, right: stage, wrong: 0, last: due - DAY })
  /** Every move learned, due in three days, except `due` ones due a minute ago. */
  function progressFor(deck: Exercise[], due: Exercise[]): Progress {
    const now = Date.now()
    const keys = new Set(due.map((item) => item.key))
    return Object.fromEntries(deck.map((item) => [item.key, keys.has(item.key) ? card(1, now - 60_000) : card(3, now + 3 * DAY)]))
  }
  const slotOf = (color: 'w' | 'b') => (color === 'w' ? W : B)
  const routeOf = (color: 'w' | 'b') => `#/practice/${color === 'w' ? 'white' : 'black'}/${slotOf(color).id}`

  async function library() {
    location.hash = '#/practice'
    await waitFor(() => !document.querySelector('.trainer') && !document.querySelector('.practice-setup') &&
      document.querySelector('main'), 'The library did not open')
  }
  async function seed(color: 'w' | 'b', progress: Progress) {
    await library()
    await slots.saveProgress(kv, slotOf(color), progress, summarize(decks[color], progress, Date.now()))
  }
  async function openOverview(color: 'w' | 'b') {
    location.hash = routeOf(color)
    await waitFor(onOverview, 'The repertoire page did not open')
  }
  /** Starts the first session the page offers, which must be a review of `expected`. */
  async function startReview(color: 'w' | 'b', progress: Progress) {
    const [first] = sessionChoices(decks[color], progress, Date.now())
    check(first?.session.mode === 'review', 'No review to start')
    const start = await waitFor(() => findButton(first.label + ' →'), 'Missing ' + first.label)
    start.click()
    await waitFor(questionReady, 'The review did not start')
    return first.label
  }
  const stored = (color: 'w' | 'b') => slots.readProgress(kv, slotOf(color))
  async function storedStage(color: 'w' | 'b', key: string, stage: number, what: string) {
    await waitFor(async () => (await stored(color))[key]?.stage === stage, what + ` (stage ${stage} not saved)`, 6000)
  }

  // A. Recall the only due move (keyboard Next): back to the page with when the next review is.
  if (flows.has('A')) {
    const target = single(decks.w).find((item) => item.move.san === 'Bb5')!
    const progress = progressFor(decks.w, [target])
    await seed('w', progress)
    await openOverview('w')
    const label = await startReview('w', progress)
    await snap('A-question')
    await playExpected('w', maps.w)
    await next('key')
    await waitFor(onOverview, 'A: did not return to the repertoire page')
    check(NEXT_REVIEW.test(notice()), 'A: unexpected status: ' + notice())
    await snap('A-overview')
    await pause(500)
    check(!document.querySelector('.trainer'), 'A: a session started on its own')
    await storedStage('w', target.key, 2, 'A: the recall')
    log('A', { label, notice: notice() })
  }

  // B. Miss the only due move: back to the page; the move stays due and isn't asked again.
  if (flows.has('B')) {
    const target = single(decks.w).find((item) => item.move.san === 'Re1')!
    const progress = progressFor(decks.w, [target])
    await seed('w', progress)
    await openOverview('w')
    const label = await startReview('w', progress)
    await missExpected('w', maps.w)
    await next('click')
    await waitFor(onOverview, 'B: did not return to the repertoire page')
    check(notice() === 'Review finished. 1 missed move is due again.', 'B: unexpected status: ' + notice())
    await snap('B-overview')
    await pause(500)
    check(!document.querySelector('.trainer'), 'B: the missed move was asked again on its own')
    check(findButton(/^Review 1 move →$/), 'B: the missed move is not offered for a later review')
    await storedStage('w', target.key, 0, 'B: the miss')
    check((await stored('w'))[target.key].wrong === 1, 'B: the miss was not counted')
    log('B', { label, notice: notice() })
  }

  // C. A backlog of twelve: after the first ten the review goes on, then returns to the page.
  if (flows.has('C')) {
    const due = single(decks.w).slice(0, 12)
    check(due.length === 12, 'C: needs 12 single moves, got ' + due.length)
    const progress = progressFor(decks.w, due)
    await seed('w', progress)
    await openOverview('w')
    const label = await startReview('w', progress)
    check(label === 'Review 10 of 12 moves', 'C: unexpected start ' + label)
    const seen: string[] = []
    for (let i = 1; i <= 12; i++) {
      seen.push(fenKey(currentFen()))
      await playExpected('w', maps.w)
      if (i === 10) await snap('C-tenth-answered')
      await next(i % 2 ? 'click' : 'key')
      if (i === 10) {
        await waitFor(questionReady, 'C: the review did not go on after ten moves')
        check(!onOverview(), 'C: returned to the page after ten moves')
        check(stats().startsWith('10 of 12 moves studied'), 'C: unexpected count ' + stats())
        await snap('C-eleventh')
      }
    }
    await waitFor(onOverview, 'C: did not return to the repertoire page')
    check(NEXT_REVIEW.test(notice()), 'C: unexpected status: ' + notice())
    check(new Set(seen).size === 12, 'C: a move was asked twice')
    await waitFor(async () => {
      const now = await stored('w')
      return due.every((item) => now[item.key]?.stage === 2)
    }, 'C: not every answer was saved', 6000)
    log('C', { label, asked: seen.length, notice: notice() })
  }

  // D. Nothing due: no review is offered and nothing starts.
  if (flows.has('D')) {
    const progress = progressFor(decks.w, [])
    await seed('w', progress)
    await openOverview('w')
    await pause(500)
    const offered = Array.from(document.querySelectorAll('.session-actions button'), (b) => b.textContent?.trim())
    check(!offered.some((text) => text?.startsWith('Review')), 'D: a review was offered with nothing due: ' + offered)
    check(!document.querySelector('.trainer') && notice() === '', 'D: something started')
    await snap('D-overview')
    log('D', { offered })
  }

  // E. Saving fails during the review: the warning stays on the page, and Retry saves every answer.
  if (flows.has('E')) {
    const due = single(decks.w).slice(3, 5)
    const progress = progressFor(decks.w, due)
    await seed('w', progress)
    await openOverview('w')
    await startReview('w', progress)
    failKey = slotKey('practice', W, 'progress')
    await playExpected('w', maps.w)
    await waitFor(() => document.querySelector('.drill-stats .warn')?.textContent?.includes('Couldn’t save your progress'),
      'E: no warning while saving fails', 6000)
    await next('click')
    await playExpected('w', maps.w)
    await next('click')
    await waitFor(onOverview, 'E: did not return to the repertoire page')
    check(NEXT_REVIEW.test(notice()), 'E: unexpected status: ' + notice())
    const alert = await waitFor(() => Array.from(document.querySelectorAll('.practice-setup [role="alert"]'))
      .find((el) => el.textContent?.includes('Couldn’t save progress or settings')), 'E: no save warning on the page', 6000)
    await snap('E-overview-failed')
    const failed = failures
    check(failed > 0, 'E: no write failed')
    failKey = null
    button('Retry', alert).click()
    await waitFor(() => !document.querySelector('.practice-setup [role="alert"]'), 'E: Retry did not clear the warning', 8000)
    await waitFor(async () => {
      const now = await stored('w')
      return due.every((item) => now[item.key]?.stage === 2)
    }, 'E: Retry did not save both answers', 6000)
    log('E', { failedWrites: failed, notice: notice() })
  }

  // F. End session in the middle: one answer saved, the rest still due.
  if (flows.has('F')) {
    const due = single(decks.w).slice(5, 8)
    const progress = progressFor(decks.w, due)
    await seed('w', progress)
    await openOverview('w')
    await startReview('w', progress)
    await playExpected('w', maps.w)
    await next('click')
    await waitFor(questionReady, 'F: no second question')
    button('End session').click()
    await waitFor(onOverview, 'F: End session did not return to the page')
    check(notice() === '', 'F: unexpected status: ' + notice())
    await waitFor(() => findButton(/^Review 2 moves →$/), 'F: the two unanswered moves are not offered')
    await waitFor(async () => {
      const now = await stored('w')
      return due.filter((item) => now[item.key]?.stage === 2).length === 1
    }, 'F: the answer was not saved', 6000)
    log('F', { offered: 'Review 2 moves' })
  }

  // G. Leave through the navigation in the middle: the answer is saved before leaving.
  if (flows.has('G')) {
    const due = single(decks.w).slice(8, 10)
    const progress = progressFor(decks.w, due)
    await seed('w', progress)
    await openOverview('w')
    await startReview('w', progress)
    await playExpected('w', maps.w)
    await next('click')
    await waitFor(questionReady, 'G: no second question')
    const link = document.querySelector<HTMLAnchorElement>('.trainer a[href="#/games"]')
    check(link, 'G: no Review link in the session')
    link.click()
    const leave = await waitFor(() => {
      const found = findButton('End and leave')
      return found && !found.disabled ? found : null
    }, 'G: no leave prompt', 6000)
    await snap('G-leave')
    leave.click()
    await waitFor(() => location.hash.startsWith('#/games'), 'G: did not leave')
    await waitFor(async () => {
      const now = await stored('w')
      return due.filter((item) => now[item.key]?.stage === 2).length === 1
    }, 'G: the answer was not saved', 6000)
    await openOverview('w')
    await waitFor(() => findButton(/^Review 1 move →$/), 'G: the unanswered move is not offered')
    log('G', { left: true })
  }

  // H. Black: a recall (keyboard Next), then a miss.
  if (flows.has('H')) {
    const recall = single(decks.b).find((item) => item.move.san === 'Nc6')!
    let progress = progressFor(decks.b, [recall])
    await seed('b', progress)
    await openOverview('b')
    await startReview('b', progress)
    await snap('H-question')
    await playExpected('b', maps.b)
    await next('key')
    await waitFor(onOverview, 'H: did not return after a recall')
    check(NEXT_REVIEW.test(notice()), 'H: unexpected status after a recall: ' + notice())
    await storedStage('b', recall.key, 2, 'H: the recall')
    const missed = single(decks.b).find((item) => item.move.san === 'd5')!
    progress = progressFor(decks.b, [missed])
    await seed('b', progress)
    await openOverview('b')
    await startReview('b', progress)
    await missExpected('b', maps.b)
    await next('click')
    await waitFor(onOverview, 'H: did not return after a miss')
    check(notice() === 'Review finished. 1 missed move is due again.', 'H: unexpected status after a miss: ' + notice())
    await snap('H-overview')
    await storedStage('b', missed.key, 0, 'H: the miss')
    log('H', { notice: notice() })
  }

  check(!banned.length, 'A finish page appeared: ' + banned.join(', '))
  check(document.documentElement.scrollWidth <= innerWidth + 1, 'The page scrolls sideways')
  metrics.banned = banned
}

report(run(), 'Study review')
