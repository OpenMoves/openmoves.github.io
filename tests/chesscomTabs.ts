// Open /tests/chesscomTabs.html on the Vite dev server through the CDP driver (tests/drivers/cdp-run.mjs), in a
// throwaway browser profile only. The app runs on a test-only IndexedDB database (its open
// request is redirected before any app module loads); other connections to it stand in for
// another tab of this version and for a tab of the released version (7f3364c). Chess.com is a
// stand-in that follows the Published-Data API (archive list and monthly archives, ascending,
// end_time in seconds, finished games only) including its caching (a monthly archive can be
// served stale for hours) and its 429 for parallel requests. Every response it serves is checked
// against that contract. Synthetic data only; the database is deleted after.
//
// On the real Games page and review page, with Chess.com saved games: concurrent updates in
// both orders, a stale cached month, a rate limit, a released tab in both orders, removal
// during another tab's update, and a tab whose data was deleted elsewhere. After each step the
// stored games are checked: no game that was saved is dropped without a message.

import { Chess } from 'chess.js'
import { historyKey, type HistoryData, type HistoryGame } from '../src/practice/gameHistory'
import type { Guard } from '../src/storage/generation'
import { StaleDataError, type KV } from '../src/storage/kv'
import { guardStorage as releasedGuard } from './released/generation'
import { saveGamesWhole } from './released/writers'

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

/** Waits for `test`; a function message describes the state when the wait timed out. */
async function waitFor<T>(test: () => T | Promise<T>, message: string | (() => Promise<string> | string), ms = 8000): Promise<NonNullable<T>> {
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

const driver = window as unknown as { __driver?: boolean; __snap?: string | null }

/** Lets the driver take a screenshot. */
async function snap(name: string) {
  if (!driver.__driver) return
  driver.__snap = name
  await waitFor(() => driver.__snap === null, 'Screenshot ' + name + ' timed out', 20000)
}

/** Types into a React-controlled input. */
function type(input: HTMLInputElement, text: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

const PREFIX = 'openmoves-chesscom-tabs-test-'
const TEST_DB = PREFIX + crypto.randomUUID()
const factory = window.indexedDB
const metrics: Record<string, unknown> = {}
;(window as unknown as { __metrics: unknown }).__metrics = metrics

const LINE = '[Event "Line"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 *\n'
const SLOT = { color: 'w', id: 'feed000000000002' } as const
const ACCOUNT = { provider: 'chesscom', username: 'Kestrel' } as const
const QUERY = { ...ACCOUNT, from: '', to: '' }
const KEY = historyKey(QUERY, 'w', true)

function drop(name: string) {
  return new Promise<void>((resolve, reject) => {
    const req = factory.deleteDatabase(name)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
  })
}

// ---- a stand-in for Chess.com's Published-Data API ---------------------------------------------

const API = 'https://api.chess.com/pub/player/kestrel/games/'
interface CcPlayer { rating: number; result: string; '@id': string; username: string }
interface CcGame {
  url: string; pgn: string; time_control: string; end_time: number; rated: boolean; fen: string
  time_class: string; rules: string; eco: string; white: CcPlayer; black: CcPlayer
}

const OPENINGS = ['e4 e5 Nf3 Nc6 Bb5 a6', 'e4 c5 Nf3 d6 d4 cxd4', 'd4 d5 c4 e6 Nc3 Nf6', 'e4 e6 d4 d5 Nc3 Bb4']
const ENDS = [
  '', '2026-10-05T12:00:00Z', '2026-11-10T12:00:00Z', '2026-12-02T12:00:00Z', '2026-12-03T12:00:00Z',
  '2026-12-04T12:00:00Z', '2026-12-05T12:00:00Z', '2026-12-06T12:00:00Z', '2026-12-07T12:00:00Z',
  '2026-12-08T12:00:00Z', '2026-12-09T12:00:00Z', '2026-12-10T12:00:00Z', '2026-12-11T12:00:00Z', '2026-12-12T12:00:00Z',
]

/** A finished live game as the monthly archive lists it. Kestrel alternates colors. */
function ccGame(n: number): CcGame {
  const kestrelWhite = n % 2 === 1
  const opponent = 'Rival' + n
  const [white, black] = kestrelWhite ? ['Kestrel', opponent] : [opponent, 'Kestrel']
  const chess = new Chess()
  let movetext = ''
  OPENINGS[n % OPENINGS.length].split(' ').forEach((san, i) => {
    chess.move(san)
    movetext += (i % 2 ? `${(i - 1) / 2 + 1}... ` : `${i / 2 + 1}. `) + `${san} {[%clk 0:02:${String(59 - i).padStart(2, '0')}.9]} `
  })
  const result = kestrelWhite ? '1-0' : '0-1'
  const url = 'https://www.chess.com/game/live/' + (153000000000 + n)
  const end = ENDS[n]
  const pgn = [
    '[Event "Live Chess"]', '[Site "Chess.com"]', `[Date "${end.slice(0, 10).replaceAll('-', '.')}"]`, '[Round "-"]',
    `[White "${white}"]`, `[Black "${black}"]`, `[Result "${result}"]`, `[CurrentPosition "${chess.fen()}"]`,
    '[TimeControl "180"]', `[Termination "${kestrelWhite ? white : black} won by resignation"]`, `[Link "${url}"]`, '',
    movetext + result, '',
  ].join('\n')
  const player = (username: string, won: boolean): CcPlayer => ({
    rating: 1500 + n, result: won ? 'win' : 'resigned', '@id': 'https://api.chess.com/pub/player/' + username.toLowerCase(), username,
  })
  return {
    url, pgn, time_control: '180', end_time: Date.parse(end) / 1000, rated: true, fen: chess.fen(), time_class: 'blitz',
    rules: 'chess', eco: 'https://www.chess.com/openings/Synthetic', white: player(white, kestrelWhite), black: player(black, !kestrelWhite),
  }
}

const monthOf = (game: CcGame) => new Date(game.end_time * 1000).toISOString().slice(0, 7).replace('-', '/')
const idOf = (n: number) => 'https://www.chess.com/game/live/' + (153000000000 + n)

/** What Chess.com has: finished games only. */
const finished: CcGame[] = []
const finish = (...ns: number[]) => ns.forEach((n) => finished.push(ccGame(n)))
/** A month Chess.com's cache still serves as it was (the API refreshes at most every 12-24 h). */
const stale = new Map<string, CcGame[]>()
/** One-shot failures by path. */
const failures = new Map<string, number>()
/** Runs once, when the next request arrives: another tab acting meanwhile. */
let meanwhile: (() => Promise<void>) | null = null
/** Holds the next request until released. */
let held: { arrived: () => void; gate: Promise<void> } | null = null
const served: string[] = []
const contract: string[] = []

function monthBody(month: string): CcGame[] {
  return finished.filter((g) => monthOf(g) === month).sort((a, b) => a.end_time - b.end_time)
}

/** Checks a request against the API's terms and the app's own request settings. */
function checkRequest(url: string, init: RequestInit | undefined) {
  const headers = new Headers(init?.headers)
  if ((init?.method ?? 'GET') !== 'GET') contract.push('not a GET: ' + url)
  if (headers.get('Accept') !== 'application/json') contract.push('unexpected Accept for ' + url)
  if (init?.cache !== 'no-store' || init?.redirect !== 'error' || init?.credentials !== 'omit') contract.push('unexpected request mode for ' + url)
  if (!/^https:\/\/api\.chess\.com\/pub\/player\/kestrel\/games\/(archives|\d{4}\/(0[1-9]|1[0-2]))$/.test(url)) contract.push('unexpected URL ' + url)
}

/** Checks a response body against the documented shapes. */
function checkBody(path: string, body: { archives?: unknown; games?: unknown }) {
  if (path === 'archives') {
    const list = body.archives as string[]
    if (!Array.isArray(list) || !list.every((u) => /^https:\/\/api\.chess\.com\/pub\/player\/kestrel\/games\/\d{4}\/\d{2}$/.test(u)))
      contract.push('archive list is not month URLs')
    if (list.some((u, i) => i > 0 && list[i - 1] >= u)) contract.push('archive list is not ascending')
    return
  }
  const games = body.games as CcGame[]
  if (!Array.isArray(games)) contract.push('month without a games array')
  games.forEach((g, i) => {
    if (i > 0 && games[i - 1].end_time > g.end_time) contract.push('month not in ascending end_time')
    if (!Number.isInteger(g.end_time) || monthOf(g) !== path) contract.push('end_time not in seconds or not in ' + path)
    for (const field of ['url', 'pgn', 'time_control', 'fen', 'time_class', 'rules', 'eco'] as const)
      if (typeof g[field] !== 'string') contract.push('missing ' + field)
    for (const side of [g.white, g.black])
      if (typeof side?.username !== 'string' || typeof side.rating !== 'number' || typeof side.result !== 'string' || typeof side['@id'] !== 'string')
        contract.push('incomplete player')
    if (!g.pgn.includes(`[White "${g.white.username}"]`) || !g.pgn.includes(`[Black "${g.black.username}"]`) ||
        !g.pgn.includes(`[Link "${g.url}"]`) || !g.pgn.includes(`[CurrentPosition "${g.fen}"]`)) contract.push('PGN headers disagree with the record')
  })
}

const realFetch = window.fetch.bind(window)
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input)
  if (!url.startsWith('https://api.chess.com/')) {
    check(!/^https?:\/\/(?!127\.0\.0\.1)/.test(url), 'Unexpected request ' + url)
    return realFetch(input, init)
  }
  checkRequest(url, init)
  const path = url.slice(API.length)
  served.push(path)
  const other = meanwhile
  meanwhile = null
  if (other) await other()
  const hold = held
  held = null
  if (hold) {
    hold.arrived()
    await hold.gate
  }
  const status = failures.get(path)
  if (status) {
    failures.delete(path)
    return new Response(JSON.stringify({ code: 0, message: 'Too many requests' }), {
      status, headers: { 'Content-Type': 'application/json', ...(status === 429 && { 'Retry-After': '60' }) },
    })
  }
  const body = path === 'archives'
    ? { archives: [...new Set(finished.map(monthOf))].sort().map((month) => API + month) }
    : { games: stale.get(path) ?? monthBody(path) }
  checkBody(path, body)
  return new Response(JSON.stringify(body), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', ETag: '"' + served.length + '"', 'Last-Modified': new Date().toUTCString() },
  })
}) as typeof fetch

/** Holds the next request (another tab's) until `release`. */
function holdNext() {
  let arrived!: () => void
  let release!: () => void
  const came = new Promise<void>((resolve) => (arrived = resolve))
  held = { arrived, gate: new Promise<void>((resolve) => (release = resolve)) }
  return { came, release }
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
  const { deleteAllData } = await import('../src/storage/reset')
  await import('../src/main')
  const { analysis } = await import('../src/engine/analysis')
  analysis.setEnabled(false)
  await waitFor(() => slots.currentStore(), 'The app did not open its store')

  // The other tab: its own connection and guard.
  const other: Guard = await guardStorage(await openIndexedDb(TEST_DB), { channel: TEST_DB, listen: false })
  const kv: KV = other.kv
  await slots.saveFile(kv, 'practice', SLOT, 'Line.pgn', LINE)
  const syncThere = () => syncAccount(kv, ACCOUNT, new AbortController().signal, () => {})
  const stored = async () => ((await kv.get<HistoryData>(KEY + '/games'))?.games ?? []).map((g) => g.id).sort()
  const ids = (...ns: number[]) => ns.map(idOf).sort()
  /** No game saved before (or offered by Chess.com and saved by any tab) is missing now. */
  async function noneLost(label: string, ...ns: number[]) {
    const now = await stored()
    const missing = ids(...ns).filter((id) => !now.includes(id))
    check(!missing.length, `${label}: saved games were dropped: ${missing.join(', ')} (stored ${now.length})`)
    return now
  }
  const steps: Record<string, unknown> = {}
  metrics.steps = steps

  // ---- the Games page, Chess.com account card ---------------------------------------------------
  location.hash = '#/games/white/' + SLOT.id
  const card = () => document.querySelector<HTMLElement>('.account-card[data-provider=chesscom]')!
  // RECONCILED (combined tree): the account's error or partial-scan warning is shown in the
  // Review notices ("Chess.com · …"), with a one-line summary in the card, not as an alert inside
  // the card. Read both wherever the delivered test read the card.
  const notices = () => Array.from(document.querySelectorAll('.review-notices p'), (p) => p.textContent ?? '')
    .filter((text) => text.startsWith('Chess.com')).join(' ')
  const cardText = () => ((card()?.innerText ?? '(no card)') + ' ' + notices()).replace(/\s+/g, ' ')
  const name = await waitFor(() => card()?.querySelector<HTMLInputElement>('input[aria-label="Chess.com username"]'), 'Missing Chess.com account')
  type(name, 'Kestrel')
  const ready = () => {
    const found = buttonMatching('Update games', card()) ?? buttonMatching('Load all games', card())
    return found && !found.disabled ? found : null
  }
  /** Clicks the card's update and waits until it finished with text matching `expect`. */
  async function update(expect: RegExp) {
    const before = served.length
    ;(await waitFor(ready, () => 'The account card did not get ready: ' + cardText())).click()
    await waitFor(() => served.length > before && ready() && expect.test(cardText()),
      () => `Expected ${expect} on the Games page: ${cardText()}`, 15000)
    return { requests: served.slice(before), text: cardText() }
  }
  // RECONCILED: see `notices`.
  const alertText = () => notices() || (card().querySelector('[role=alert]')?.textContent ?? '')

  // 0. First load through the card.
  finish(1, 2, 3)
  let r = await update(/3 games saved/)
  check(JSON.stringify(r.requests) === JSON.stringify(['archives', '2026/12', '2026/11', '2026/10']), 'Unexpected first requests: ' + r.requests)
  steps.load = { requests: r.requests, stored: await noneLost('first load', 1, 2, 3) }
  await snap('cc-loaded')
  console.info('0. first load: 3 games over Oct-Dec, newest month first')

  // 1. Another tab saves first, while this page's update runs; this page then gets a stale month.
  finish(4)
  meanwhile = async () => {
    const fresh = monthBody('2026/12')
    finish(5)
    const there = await syncThere()
    check(there.savedAt && there.games.length === 5, 'The other tab could not save')
    stale.set('2026/12', fresh) // This page's request hits a cached copy from before game 5.
  }
  r = await update(/changed in another tab/)
  await waitFor(() => cardText().includes('5 games saved'), () => 'The page does not show the newer saved games: ' + cardText())
  const conflict = alertText()
  await noneLost('after the conflict', 1, 2, 3, 4, 5)
  await snap('cc-conflict')
  // Update again while Chess.com still serves the stale month: refused, nothing saved.
  r = await update(/omitted 1 saved game/)
  const omitted = alertText()
  await noneLost('after the stale month', 1, 2, 3, 4, 5)
  await snap('cc-stale-month')
  // The cache refreshed: the update goes through.
  stale.delete('2026/12')
  r = await update(/No new games returned/)
  steps.otherFirst = { conflict, omitted, retry: r.requests, stored: await noneLost('after retrying', 1, 2, 3, 4, 5) }
  console.info('1. other tab first: refused with a message, newer games shown; a stale month is refused; retry saves')

  // 2. This page saves first while another tab's update is in flight.
  finish(6)
  const hold = holdNext()
  const thereLate = syncThere().then((v) => ({ ok: true as const, v }), (e: Error) => ({ ok: false as const, e }))
  await hold.came
  r = await update(/1 new game/)
  await noneLost('this page first', 1, 2, 3, 4, 5, 6)
  finish(7)
  hold.release()
  const late = await thereLate
  check(!late.ok && late.e.name === 'SavedGamesChangedError', 'The other tab saved over this page’s update: ' + (late.ok ? 'saved' : late.e.message))
  await noneLost('after the other tab was refused', 1, 2, 3, 4, 5, 6)
  const retried = await syncThere()
  check(retried.savedAt, 'The other tab’s retry did not save')
  await noneLost('after the other tab retried', 1, 2, 3, 4, 5, 6, 7)
  r = await update(/7 games saved/)
  steps.pageFirst = { otherTab: late.ok ? '' : late.e.message, stored: await noneLost('after updating here', 1, 2, 3, 4, 5, 6, 7) }
  console.info('2. this page first: the other tab is refused, retries and adds its game; nothing lost')

  // 3. A rate limit during the update, then a retry.
  finish(8)
  failures.set('2026/12', 429)
  r = await update(/rate limit/)
  const limited = alertText()
  check(cardText().includes('7 games saved'), 'The failed update changed what the page shows: ' + cardText())
  await noneLost('after the rate limit', 1, 2, 3, 4, 5, 6, 7)
  check(!(await stored()).includes(idOf(8)), 'A failed update saved games')
  await snap('cc-rate-limit')
  r = await update(/1 new game/)
  check(JSON.stringify(r.requests) === JSON.stringify(['archives', '2026/12']), 'An update should re-read only the latest month: ' + r.requests)
  steps.rateLimit = { error: limited, retry: r.requests, stored: await noneLost('after the retry', 1, 2, 3, 4, 5, 6, 7, 8) }
  console.info('3. rate limit: nothing saved, saved games kept; retry re-reads only the latest month')

  // 4a. A tab of the released version that opened before this page's update writes after it.
  const old = await releasedGuard(await openIndexedDb(TEST_DB), { channel: TEST_DB + '-released', listen: false })
  const oldView = (await old.kv.get<HistoryData>(KEY + '/games'))!.games
  finish(9)
  r = await update(/1 new game/)
  let fenced = false
  try {
    await saveGamesWhole(old.kv, QUERY, 'w', true, oldView)
  } catch (error) {
    fenced = error instanceof StaleDataError
  }
  check(fenced && !(await old.check()), 'The released tab wrote its older list after this page saved')
  old.close()
  await noneLost('after the released tab', 1, 2, 3, 4, 5, 6, 7, 8, 9)
  // 4b. A released tab writes first, during this page's update.
  const older = await releasedGuard(await openIndexedDb(TEST_DB), { channel: TEST_DB + '-released2', listen: false })
  finish(10)
  meanwhile = async () => {
    const list = (await older.kv.get<HistoryData>(KEY + '/games'))!.games
    const g10 = ccGame(10)
    const record: HistoryGame = { id: g10.url, time: g10.end_time * 1000, white: g10.white.username, black: g10.black.username, pgn: g10.pgn, error: '', month: '2026/12' }
    await saveGamesWhole(older.kv, QUERY, 'w', true, [record, ...list])
  }
  r = await update(/changed in another tab/)
  await noneLost('after the released tab saved first', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10)
  r = await update(/No new games returned|games saved/)
  older.close()
  steps.released = { fenced, stored: await noneLost('after retrying over the released save', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10) }
  await snap('cc-released')
  console.info('4. released tab: fenced after this page saved; when it saved first, this page asked and kept its games')

  // 5. Remove saved games here while another tab's update is in flight.
  finish(11)
  const hold2 = holdNext()
  const thereRemoved = syncThere().then((v) => ({ ok: true as const, v }), (e: Error) => ({ ok: false as const, e }))
  await hold2.came
  const manage = Array.from(card().querySelectorAll('details > summary')).find((s) => s.textContent?.trim() === 'Manage saved games')
  check(manage, 'Missing Manage saved games')
  if (!(manage.parentElement as HTMLDetailsElement).open) (manage as HTMLElement).click()
  button('Remove saved games', card()).click()
  const ask = await waitFor(() => document.querySelector<HTMLDialogElement>('dialog.ask[open]'), 'No question before removing')
  button('Remove', ask).click()
  await waitFor(async () => !(await kv.get(KEY)), 'Removing did not remove the saved games')
  hold2.release()
  const afterRemove = await thereRemoved
  check(!afterRemove.ok && afterRemove.e.name === 'SavedGamesChangedError', 'The other tab saved removed games back: ' + (afterRemove.ok ? 'saved' : afterRemove.e.message))
  const left = (await kv.keys()).filter((k) => k.startsWith('game-history/'))
  check(!left.length, 'Removed games are back: ' + left.join(', '))
  steps.removed = { otherTab: afterRemove.ok ? '' : afterRemove.e.message }
  console.info('5. removal: kept; the other tab’s in-flight update could not save them back')

  // ---- the review page with Chess.com -------------------------------------------------------------
  location.hash = '#/practice/white/' + SLOT.id + '/games'
  const toggle = await waitFor(() => buttonMatching('Chess.com'), 'Missing Chess.com source')
  toggle.click()
  await waitFor(() => toggle.getAttribute('aria-pressed') === 'true', 'Chess.com was not chosen')
  const username = await waitFor(() => document.querySelector<HTMLInputElement>('#game-username'), 'Missing username')
  type(username, 'Kestrel')
  const reviewReady = () => {
    const found = buttonMatching('Update games') ?? buttonMatching('Load all games')
    return found && !found.disabled ? found : null
  }
  const warnings = () => Array.from(document.querySelectorAll('.warn[role=alert]'), (n) => n.textContent ?? '').join(' | ')
  // 6. Another tab saves while this page loads.
  finish(12)
  meanwhile = async () => {
    const there = await syncThere()
    check(there.savedAt, 'The other tab could not save')
  }
  ;(await waitFor(reviewReady, 'Load all games stayed disabled')).click()
  await waitFor(() => /changed in another tab/.test(warnings()), () => 'No message on the review page: ' + warnings(), 15000)
  await noneLost('review page conflict', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12)
  await snap('cc-review-conflict')
  button('Change search').click()
  let before = served.length
  ;(await waitFor(reviewReady, 'Update games stayed disabled')).click()
  await waitFor(() => served.length > before && buttonMatching('Change search'), 'The review page did not finish updating', 15000)
  const reviewRetry = warnings()
  steps.reviewConflict = { retryWarnings: reviewRetry, stored: await noneLost('review page retry', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12) }
  console.info('6. review page: refused with a message while another tab saved; Update games saves; nothing lost')

  // 7. Another tab saved game 13 from a fresh copy; this page then gets Chess.com's stale month.
  const fresh = monthBody('2026/12')
  finish(13)
  check((await syncThere()).savedAt, 'The other tab could not save game 13')
  stale.set('2026/12', fresh)
  const savedBefore = (await kv.get<{ savedAt: number }>(KEY))!.savedAt
  button('Change search').click()
  before = served.length
  ;(await waitFor(reviewReady, 'Update games stayed disabled')).click()
  await waitFor(async () => served.length > before && buttonMatching('Change search') &&
    (/omitted/.test(warnings()) || (await kv.get<{ savedAt: number }>(KEY))!.savedAt !== savedBefore),
  () => 'The review page did not finish: ' + warnings(), 15000)
  const reviewStale = warnings()
  await snap('cc-review-stale-month')
  await noneLost('review page with a stale month', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13)
  check(/omitted 1 saved game/.test(reviewStale), 'No message that Chess.com left out a saved game: ' + reviewStale)
  stale.delete('2026/12')
  steps.reviewStale = { warning: reviewStale }
  console.info('7. review page, stale month: refused with a message; the saved game stays')

  // 8. This tab after Delete all data in another tab: its update saves nothing.
  location.hash = '#/games/white/' + SLOT.id
  await waitFor(() => card()?.querySelector<HTMLInputElement>('input[aria-label="Chess.com username"]'), 'Missing Chess.com account')
  await waitFor(ready, () => 'The account card did not get ready: ' + cardText())
  await deleteAllData(other.changes, null)
  ;(await waitFor(ready, 'not ready')).click()
  const banner = await waitFor(() => document.querySelector('.stale-banner'), () => 'No reload banner: ' + cardText(), 15000)
  await waitFor(() => ready(), 'The card stayed busy')
  const leftAfter = (await kv.keys()).filter((k) => k.startsWith('game-history/'))
  check(!leftAfter.length, 'A tab of deleted data saved games: ' + leftAfter.join(', '))
  // RECONCILED (stale-tab wording): say why nothing was saved. Never "check browser storage",
  // "unchanged" or "kept" for games another tab deleted.
  const outdated = await waitFor(() => /Reload this page to continue/.test(cardText()) ? cardText() : null, () => 'No out-of-date message: ' + cardText())
  check(/Not saved · Reload this page/.test(outdated), 'No accurate summary in the card: ' + outdated)
  check(alertText().includes('OpenMoves data was replaced or deleted in another tab. Nothing was saved here. Reload this page to continue.'), 'No accurate message: ' + alertText())
  check(!/browser storage|unchanged|kept/i.test(outdated), 'Misleading text after a deletion in another tab: ' + outdated)
  steps.deleted = { banner: banner.textContent, card: outdated, notice: alertText() }
  await snap('cc-deleted-elsewhere')
  console.info('8. data deleted in another tab: this tab saves nothing and asks to reload')

  // 9. RECONCILED (added): the review page in the same out-of-date tab. Another, current tab adds
  // the repertoire again; this tab can still read and compare, but saves nothing and says why.
  const current: Guard = await guardStorage(await openIndexedDb(TEST_DB), { channel: TEST_DB + '-current', listen: false })
  await slots.saveFile(current.kv, 'practice', SLOT, 'Line.pgn', LINE)
  current.close()
  location.hash = '#/practice/white/' + SLOT.id + '/games'
  const source = await waitFor(() => buttonMatching('Chess.com'), 'Missing Chess.com source')
  if (source.getAttribute('aria-pressed') !== 'true') source.click()
  await waitFor(() => source.getAttribute('aria-pressed') === 'true', 'Chess.com was not chosen')
  const name9 = await waitFor(() => document.querySelector<HTMLInputElement>('#game-username'), 'Missing username')
  if (name9.value.trim() !== 'Kestrel') type(name9, 'Kestrel')
  before = served.length
  ;(await waitFor(reviewReady, 'The review page did not get ready')).click()
  const staleWarning = await waitFor(() => served.length > before && /replaced or deleted in another tab/.test(warnings()) ? warnings() : null,
    () => 'No out-of-date warning on the review page: ' + warnings(), 15000)
  check(staleWarning.includes('These results weren’t saved. Reload this page to continue.') && !/browser storage|unchanged/.test(staleWarning),
    'Misleading review warning: ' + staleWarning)
  const leftAfterReview = (await kv.keys()).filter((k) => k.startsWith('game-history/'))
  check(!leftAfterReview.length, 'An out-of-date review page saved games: ' + leftAfterReview.join(', '))
  check(document.querySelector('.stale-banner'), 'The reload banner went away')
  steps.deletedReview = { warning: staleWarning }
  await snap('cc-deleted-elsewhere-review')
  console.info('9. review page in the same tab: compared, nothing saved, and the warning says why')

  metrics.requests = served.length
  metrics.contract = contract
  check(!contract.length, 'The stand-in left the API contract: ' + contract.join('; '))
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
    document.title = result.textContent = 'PASS — two-tab Chess.com games screens'
  },
  (error: Error) => {
    document.title = result.textContent = `FAIL — ${error.message}`
    console.error(error)
  },
)
