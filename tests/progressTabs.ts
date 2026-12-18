// Open /tests/progressTabs.html on the Vite dev server through the CDP driver
// (tests/drivers/cdp-run.mjs), in a throwaway browser profile only: moves are played on the real board with
// trusted input, which the board library requires. The app runs on a test-only IndexedDB
// database (its open request is redirected before any app module loads); other connections
// to it stand in for another tab of this version and for a tab of the released version.
// Lichess is a stand-in in this page. Synthetic data; the database is deleted after.
//
// On the real screens: answers given here and in another tab are both kept; a reset in the
// other tab is shown here and not undone; Reset progress here clears answers the other tab
// gave before it; Save for new repertoires asks before replacing defaults saved in another
// tab; and both game pages say so, and keep the other tab's games, when it saved first.

import { buildDeck } from '../src/practice/deck'
import { historyKey, type HistoryData } from '../src/practice/gameHistory'
import { buildLines } from '../src/practice/lines'
import type { Guard } from '../src/storage/generation'
import { StaleDataError, type KV } from '../src/storage/kv'
import { buildRepertoire } from '../src/repertoire'
import { parsePgn } from '../src/pgn/parse'
import { guardStorage as releasedGuard } from './released/generation'
import { site, WREN, type SiteGame } from './progressWriters'

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

/** Waits for `test`; a function message describes the state when the wait timed out. */
async function waitFor<T>(test: () => T | Promise<T>, message: string | (() => Promise<string>), ms = 8000): Promise<NonNullable<T>> {
  const deadline = performance.now() + ms
  for (;;) {
    const value = await test()
    if (value) return value as NonNullable<T>
    if (performance.now() >= deadline) throw new Error(typeof message === 'string' ? message : await message())
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
}

function buttonMatching(label: string | RegExp, scope: ParentNode = document) {
  return Array.from(scope.querySelectorAll('button')).find((b) => {
    const text = b.textContent?.trim() ?? ''
    return typeof label === 'string' ? text === label : label.test(text)
  })
}

function button(label: string | RegExp, scope: ParentNode = document) {
  const found = buttonMatching(label, scope)
  check(found instanceof HTMLButtonElement, `Missing button ${label}`)
  return found
}

const driver = window as unknown as { __driver?: boolean; __snap?: string | null; __click?: [number, number] | null }

/** Lets the driver take a screenshot. */
async function snap(name: string) {
  if (!driver.__driver) return
  driver.__snap = name
  await waitFor(() => driver.__snap === null, 'Screenshot ' + name + ' timed out', 20000)
}

/** A trusted tap at a point of the viewport, from the driver. */
async function tap(x: number, y: number) {
  check(driver.__driver, 'Playing moves needs the CDP driver (cdp-run.mjs) for trusted input')
  driver.__click = [Math.round(x), Math.round(y)]
  await waitFor(() => driver.__click === null, 'Tap timed out', 10000)
}

/** Opens a closed <details> by its summary, as a person would. */
function expand(summary: string) {
  const found = Array.from(document.querySelectorAll('details > summary')).find((s) => s.textContent?.trim() === summary)
  check(found, 'Missing section ' + summary)
  const details = found.parentElement as HTMLDetailsElement
  if (!details.open) (found as HTMLElement).click()
  return details
}

/** Types into a React-controlled input. */
function type(input: HTMLInputElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

const PREFIX = 'openmoves-progress-tabs-test-'
const TEST_DB = PREFIX + crypto.randomUUID()
const factory = window.indexedDB
const metrics: Record<string, unknown> = {}
;(window as unknown as { __metrics: unknown }).__metrics = metrics

const LINE = '[Event "Line"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 *\n'
const SLOT = { color: 'w', id: 'feed000000000001' } as const
// The board squares of each of White's moves in LINE.
const SQUARES: Record<string, [string, string]> = { e4: ['e2', 'e4'], Nf3: ['g1', 'f3'], Bb5: ['f1', 'b5'] }

function drop(name: string) {
  return new Promise<void>((resolve, reject) => {
    const req = factory.deleteDatabase(name)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
  })
}

// ---- a stand-in for Lichess -------------------------------------------------------------------

let serving: SiteGame[] = []
/** Runs once, when the page asks next: another tab saving while this one loads. */
let meanwhile: (() => Promise<void>) | null = null
let requests = 0
const realFetch = window.fetch.bind(window)
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith('https://lichess.org/')) {
    check(!/^https?:\/\/(?!127\.0\.0\.1)/.test(url), 'Unexpected request ' + url)
    return realFetch(input, init)
  }
  requests++
  const answer = serving
  const other = meanwhile
  meanwhile = null
  if (other) await other()
  return new Response(answer.map((g) => JSON.stringify(g)).join('\n'))
}) as typeof fetch

// ---- the board ---------------------------------------------------------------------------------

function square(name: string): [number, number] {
  const board = document.querySelector('.drill-board cg-board')
  check(board, 'Missing practice board')
  const r = board.getBoundingClientRect()
  const file = name.charCodeAt(0) - 97
  const rank = Number(name[1]) - 1
  return [r.left + (r.width * (file + 0.5)) / 8, r.top + (r.height * (7 - rank + 0.5)) / 8]
}

/** Plays the move the trainer asks for, by tapping its two squares, until it is accepted. */
async function answerHere() {
  const heading = () => document.querySelector('.drill-task h1')?.textContent ?? ''
  const path = () => document.querySelector('.drill-path span')?.textContent ?? ''
  for (let attempt = 0; attempt < 4; attempt++) {
    await waitFor(() => !document.querySelector('.replay-progress') && document.querySelector('.drill-board cg-board'),
      'The trainer did not get ready')
    const asked = /Play \d+\.(\S+)/.exec(heading())?.[1] ?? (path().includes('Nc6') ? 'Bb5' : path().includes('e5') ? 'Nf3' : 'e4')
    const [from, to] = SQUARES[asked]
    document.querySelector('.drill-board')!.scrollIntoView({ block: 'center' })
    await new Promise((resolve) => requestAnimationFrame(resolve))
    await tap(...square(from))
    await tap(...square(to))
    try {
      await waitFor(() => buttonMatching('Next →'), 'not accepted', 2500)
      return asked
    } catch {
      // A tap during an animation is ignored. Try again.
    }
  }
  throw new Error('Could not play the move on the board: ' + heading())
}

// ---- the run -----------------------------------------------------------------------------------

async function run() {
  for (const { name } of await factory.databases()) if (name?.startsWith(PREFIX)) await drop(name)
  // Only the app's own database name is redirected, and only in this test document.
  const open = factory.open.bind(factory)
  Object.defineProperty(window, 'indexedDB', {
    value: new Proxy(factory, {
      get(target, prop) {
        if (prop === 'open') return (name: string, version?: number) => open(name === 'openup' ? TEST_DB : name, version)
        const value = Reflect.get(target, prop)
        return typeof value === 'function' ? value.bind(target) : value
      },
    }),
  })
  history.replaceState(null, '', '#/practice')
  const { openIndexedDb } = await import('../src/storage/kv')
  const { guardStorage } = await import('../src/storage/generation')
  const slots = await import('../src/storage/slots')
  const { syncAccount } = await import('../src/practice/accountHistory')
  const { loadPublicGames } = await import('../src/practice/publicGames')
  await import('../src/main')
  const { analysis } = await import('../src/engine/analysis')
  analysis.setEnabled(false)
  await waitFor(() => slots.currentStore(), 'The app did not open its store')

  // The other tab: its own connection and guard.
  const other: Guard = await guardStorage(await openIndexedDb(TEST_DB), { channel: TEST_DB, listen: false })
  const kv: KV = other.kv
  await slots.saveFile(kv, 'practice', SLOT, 'Line.pgn', LINE)
  const meta = (await slots.readMeta(kv, 'practice', SLOT))!
  const deck = buildDeck(buildLines(buildRepertoire(parsePgn(LINE).games), { color: 'w', maxMove: null, chapters: null }), null)
  const key = (san: string) => deck.find((item) => item.move.san === san)!.key
  const practiceDeck = { hash: meta.hash, deck }
  const stored = () => slots.readProgress(kv, SLOT)
  const say = (card: string, at = Date.now()) => slots.saveAnswers(kv, SLOT, [{ card, outcome: 'right', at }], practiceDeck)

  // ---- 1. Answers here and in the other tab: both stay, and this page shows both ----------
  location.hash = '#/practice/white/' + SLOT.id
  await waitFor(() => buttonMatching(/^Learn 3 new moves/), 'Missing Learn 3 new moves')
  await say(key('Bb5')) // The other tab answers 3.Bb5 after this page opened.
  button(/^Learn 3 new moves/).click()
  check(await answerHere() === 'e4', 'Expected 1.e4 first')
  button('End session').click()
  await waitFor(async () => {
    const p = await stored()
    return p[key('e4')] && p[key('Bb5')]
  }, async () => 'An answer was lost; stored: ' + JSON.stringify(Object.keys(await stored()).map((k) => k.split('|')[1])))
  // This page now counts the other tab's answer too: only 2.Nf3 is new.
  await waitFor(() => buttonMatching(/^Learn 1 new move/), 'This page does not show the other tab’s answer')
  check((await stored())[key('Bb5')].right === 1, 'The other tab’s answer changed')
  metrics.answers = { stored: Object.keys(await stored()).length, sessions: Array.from(document.querySelectorAll('.session-actions button'), (b) => b.textContent) }
  await snap('answers-both-kept')
  console.info('answers: this tab’s 1.e4 and the other tab’s 3.Bb5 are both stored and shown')

  // ---- 2. Reset in the other tab, then an answer here --------------------------------------
  const resetThere = await slots.resetProgress(kv, SLOT)
  button(/^Learn 1 new move/).click()
  check(await answerHere() === 'Nf3', 'Expected 2.Nf3')
  const notice = await waitFor(() => Array.from(document.querySelectorAll('.warn[role=status]'))
    .find((n) => n.textContent?.includes('Progress was reset in another tab.')), 'No notice about the reset')
  await snap('reset-elsewhere-trainer')
  const afterReset = await stored()
  check(Object.keys(afterReset).join() === key('Nf3'), 'The reset was undone: ' + Object.keys(afterReset).join())
  check(afterReset[key('Nf3')].right === 0 && afterReset[key('Nf3')].stage === 0, 'Old history came back')
  button('End session').click()
  await waitFor(() => buttonMatching(/^Learn 2 new moves/), 'This page still shows the progress from before the reset')
  check(document.body.textContent!.includes('Progress was reset in another tab.'), 'The notice is gone on the setup page')
  metrics.resetThere = { notice: notice.textContent, stored: Object.keys(afterReset).length, at: resetThere }
  await snap('reset-elsewhere-setup')
  console.info('reset in the other tab: shown here, not undone by this tab’s answer')

  // ---- 3. Reset progress here; the other tab's late save of an earlier answer -------------
  const before = Date.now() - 1
  expand('Advanced settings')
  button('Reset progress').click()
  const confirmReset = await waitFor(() => document.querySelector<HTMLDialogElement>('dialog.ask[open]'), 'No reset question')
  button('Reset', confirmReset).click()
  const resetHere = await waitFor(async () => {
    const at = (await slots.readSettings(kv, SLOT)).progressResetAt
    return at && at > resetThere && !Object.keys(await stored()).length && at
  }, 'Reset progress did not clear everything')
  const late = await say(key('Bb5'), before)
  check(late.dropped === 1 && !Object.keys(await stored()).length, 'An answer given before the reset was saved after it')
  const later = await say(key('Bb5'))
  check(later.dropped === 0 && (await stored())[key('Bb5')]?.right === 1, 'An answer given after the reset was lost')
  metrics.resetHere = { at: resetHere, lateDropped: late.dropped, laterKept: Object.keys(later.progress).length }
  await snap('reset-here')
  console.info('reset here: the other tab’s earlier answer is not saved after it, a later one is')

  // ---- 4. Save for new repertoires vs defaults saved in another tab -------------------------
  await slots.savePracticeDefaults(kv, { ...slots.DEFAULT_PRACTICE, maxMove: 7 })
  const defaults = expand('Defaults')
  button('Save for new repertoires', defaults).click()
  let question = await waitFor(() => document.querySelector<HTMLDialogElement>('dialog.ask[open]'), 'No question before replacing')
  check(question.innerText.includes('saved in another tab'), 'Unclear question: ' + question.innerText)
  await snap('defaults-question')
  button('Cancel', question).click()
  await waitFor(() => defaults.textContent?.includes('Defaults unchanged'), 'No message after keeping them')
  check((await kv.get<{ maxMove: number }>('practice/defaults'))?.maxMove === 7, 'The other tab’s defaults were replaced')
  // Saved again there; a tab of the released version opens; this page replaces them, after asking.
  await slots.savePracticeDefaults(kv, { ...slots.DEFAULT_PRACTICE, maxMove: 9 })
  const old = await releasedGuard(await openIndexedDb(TEST_DB), { channel: TEST_DB + '-released', listen: false })
  button('Save for new repertoires', defaults).click()
  question = await waitFor(() => document.querySelector<HTMLDialogElement>('dialog.ask[open]'), 'No question the second time')
  button('Replace', question).click()
  await waitFor(() => defaults.textContent?.includes('Saved for new repertoires.'), 'Replacing failed')
  const saved = await kv.get<Record<string, unknown>>('practice/defaults')
  check(saved && saved.maxMove !== 9 && !('progressResetAt' in saved), 'Wrong defaults stored: ' + JSON.stringify(saved))
  let fenced = false
  try {
    await old.kv.put({ 'practice/defaults': { maxMove: 1 } })
  } catch (error) {
    fenced = error instanceof StaleDataError
  }
  check(fenced && !(await old.check()), 'The released tab could still write after this page saved')
  old.close()
  metrics.defaults = { asked: 2, kept: 7, replacedWithMaxMove: saved.maxMove, releasedFenced: fenced }
  await snap('defaults-replaced')
  console.info('defaults: asked before replacing; kept on Cancel, replaced on Replace; released tab fenced')

  // ---- 5. Review mistakes: the other tab saved the same games while these loaded ---------
  location.hash = '#/practice/white/' + SLOT.id + '/games'
  const username = await waitFor(() => document.querySelector<HTMLInputElement>('#game-username'), 'Missing username')
  type(username, 'Wren')
  await waitFor(() => !button('Load all games').disabled, 'Load all games stayed disabled')
  const recentKey = historyKey(WREN, 'w', true)
  const savedIds = async () => ((await kv.get<HistoryData>(recentKey + '/games'))?.games ?? []).map((g) => g.id).sort()
  serving = [site(2), site(1)]
  meanwhile = async () => {
    const mine = serving
    serving = [site(3), site(1)]
    const there = await loadPublicGames(WREN, buildRepertoire(parsePgn(LINE).games), 'w', new AbortController().signal,
      undefined, 'recent', undefined, { kv, action: 'update' })
    check(there.savedAt, 'The other tab could not save')
    serving = mine
  }
  button('Load all games').click()
  const warning = await waitFor(() => Array.from(document.querySelectorAll('.warn[role=alert]'))
    .find((n) => n.textContent?.includes('changed in another tab')), 'No message that the games were not saved', 15000)
  check(JSON.stringify(await savedIds()) === JSON.stringify([site(1).id, site(3).id].sort()), 'The other tab’s games were replaced')
  warning.scrollIntoView({ block: 'center' })
  await snap('games-conflict')
  // Update again: from the newer copy, nothing is lost.
  button('Change search').click()
  await waitFor(() => buttonMatching('Update games'), 'Missing Update games')
  button('Update games').click()
  await waitFor(async () => (await savedIds()).length === 3, async () => 'Updating again did not combine both: ' + JSON.stringify(await savedIds()), 15000)
  metrics.review = { warning: warning.textContent, afterUpdate: await savedIds() }
  console.info('review page: refused with a message, then combined on Update games')

  // ---- 6. Games page: the other tab updated the account during this update ---------------
  location.hash = '#/games/white/' + SLOT.id
  const card = () => document.querySelector<HTMLElement>('.account-card[data-provider=lichess]')!
  const name = await waitFor(() => card()?.querySelector<HTMLInputElement>('input[aria-label="Lichess username"]'), 'Missing account')
  if (name.value !== 'Wren') type(name, 'Wren')
  // Enabled once the card has read this account's saved games.
  const ready = () => {
    const found = buttonMatching('Update games', card()) ?? buttonMatching('Load all games', card())
    return found && !found.disabled ? found : null
  }
  await waitFor(ready, 'The account card did not get ready')
  const accountIds = async () => {
    const ids = new Set<string>()
    for (const color of ['w', 'b'] as const) {
      for (const g of (await kv.get<HistoryData>(historyKey(WREN, color, true) + '/games'))?.games ?? []) ids.add(g.id)
    }
    return [...ids].sort()
  }
  // This tab's request gets games 1-4. The other tab asks a moment later, when game 5 has
  // finished, and saves all five. This tab's save would drop game 5.
  serving = [site(4), site(3), site(2), site(1)]
  meanwhile = async () => {
    serving = [site(5), site(4), site(3), site(2), site(1)]
    await syncAccount(kv, { provider: 'lichess', username: 'Wren' }, new AbortController().signal, () => {})
  }
  ready()!.click()
  // RECONCILED (combined tree): the account's error is shown in the Review notices
  // ("Lichess · …"), with a one-line summary in the card, not as an alert inside the card.
  const accountNotice = () => Array.from(document.querySelectorAll('.review-notices p')).find((p) => p.textContent?.startsWith('Lichess'))
  const error = await waitFor(() => {
    const alert = accountNotice() ?? card().querySelector('[role=alert]')
    return alert?.textContent?.includes('changed in another tab') ? alert : null
  }, 'No message on the Games page', 15000).catch((e: Error) => {
    throw new Error(e.message + ': ' + card().innerText.replace(/\s+/g, ' ') + ' | notice: ' + (accountNotice()?.textContent ?? '') + ' (requests ' + requests + ')')
  })
  const otherIds = await accountIds()
  check(otherIds.length === 5 && otherIds.includes(site(5).id), 'The other tab’s update was replaced: ' + otherIds)
  await waitFor(() => card().textContent?.includes(otherIds.length + ' games saved'), 'The page does not show the newer saved games')
  card().scrollIntoView({ block: 'center' })
  await snap('account-conflict')
  const savedAt = async () => (await kv.get<{ savedAt: number }>(historyKey(WREN, 'w', true)))?.savedAt
  const otherSave = await savedAt()
  ;(await waitFor(ready, 'Update games stayed disabled')).click()
  await waitFor(async () => (await savedAt()) !== otherSave, 'Updating again did not save', 15000)
  check(JSON.stringify(await accountIds()) === JSON.stringify(otherIds), 'Updating again lost games: ' + await accountIds())
  metrics.account = { error: error.textContent, otherIds, after: await accountIds(), requests }
  console.info('games page: refused with a message and the newer copy shown; Update games keeps the other tab’s game 5')
  other.close()
}

async function cleanup() {
  await drop(TEST_DB)
  const left = (await factory.databases()).map((d) => d.name)
  check(!left.some((name) => name?.startsWith(PREFIX)), 'Test database was not deleted')
  console.info('test database deleted; databases left: ' + JSON.stringify(left))
}

const result = document.querySelector('#result')!
run().finally(cleanup).then(
  () => {
    document.title = result.textContent = 'PASS — two-tab progress, defaults and games screens'
  },
  (error: Error) => {
    document.title = result.textContent = `FAIL — ${error.message}`
    console.error(error)
  },
)
