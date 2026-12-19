// Saved-game loads in Review mistakes on the real screens, with synthetic data only.
// Open /tests/loadState.html on the Vite dev server in a throwaway browser profile; a driver
// (tests/drivers/cdp-run.mjs) reads the result from the page title. The page reloads itself between some steps and keeps
// its place in sessionStorage. The app's database is redirected to a test database that a new
// run deletes first. Lichess and Chess.com are stand-ins: a long Lichess history streamed in
// chunks, and six monthly Chess.com archives. Either can be held at a given point.
//
// Covers, for a first load and for an update: leaving Review while games load and coming back;
// a load that ends while Review is closed (its saved games, or how it stopped, are shown on
// return); Cancel; a dropped connection; an update that adds games; what every visit does by
// itself (gets new games without a word, goes on with a load a reload cut off, says nothing
// when offline); and deleting all data in this tab while a load runs in the background
// (nothing is written afterwards).
// `?observe` records every unmet expectation and goes on, to describe a build's behaviour.

import { Chess } from 'chess.js'
import { check, sleep, waitFor as poll } from './pageKit'

const waitFor = <T>(test: () => T | Promise<T>, message: string | (() => string), ms = 15000) => poll(test, message, ms)

const observe = new URLSearchParams(location.search).has('observe')
const STEP = 'loadState.step'
const DB = 'loadState.db'
const LOG = 'loadState.log'
const FAILED = 'loadState.failed'
const EXTRA = 'loadState.extra'
const OFFLINE = 'loadState.offline'
const SAVED = 'loadState.saved'
const PREFIX = 'openmoves-loadstate-test-'

const factory = window.indexedDB
const fresh = !sessionStorage.getItem(DB)
if (fresh) sessionStorage.setItem(DB, PREFIX + crypto.randomUUID())
const TEST_DB = sessionStorage.getItem(DB)!
const log: string[] = JSON.parse(sessionStorage.getItem(LOG) ?? '[]')
const failed: string[] = JSON.parse(sessionStorage.getItem(FAILED) ?? '[]')
const unexpected: string[] = []
;(window as unknown as { __metrics: unknown }).__metrics = { log, failed, unexpected }

function note(text: string) {
  const line = `${new Date().toISOString().slice(11, 23)} ${text}`
  log.push(line)
  sessionStorage.setItem(LOG, JSON.stringify(log))
  console.info(line)
}

class Unmet extends Error {}

/** In observe mode an unmet expectation is recorded and ends only the current scenario. */
function expect(ok: unknown, message: string): asserts ok {
  if (ok) return
  if (!observe) throw new Error(message)
  failed.push(message)
  sessionStorage.setItem(FAILED, JSON.stringify(failed))
  note('UNMET: ' + message)
  throw new Unmet(message)
}


function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise((resolve, reject) => {
    const stop = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    signal.addEventListener('abort', stop, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', stop))
  })
}

interface Gate { at: number; open: Promise<void>; release(): void }
function gate(at: number): Gate {
  let release!: () => void
  const open = new Promise<void>((resolve) => (release = resolve))
  return { at, open, release }
}

// ---- Lichess: one long history, newest first, streamed in chunks ---------------------------

const BASE_TIME = Date.parse('2026-06-01T00:00:00Z')
const OPENINGS = [
  'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6', 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6', 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7',
  'e4 e6 d4 d5 Nc3 Bb4 e5 c5', 'c4 e5 Nc3 Nf6 g3 d5 cxd5 Nxd5',
]
for (const line of OPENINGS) {
  const chess = new Chess()
  for (const san of line.split(' ')) chess.move(san)
}

const lichess = {
  total: 3000,
  chunk: 50,
  every: 25,
  /** Each export waits after this many games until released. */
  hold: null as Gate | null,
  /** Each export drops the connection after this many games. */
  failAt: Infinity,
  requests: 0,
  sent: 0,
  cancelled: 0,
  finished: 0,
}
const extra = () => Number(sessionStorage.getItem(EXTRA) ?? 0)

interface LichessRecord {
  id: string; createdAt: number; variant: 'standard'; status: 'resign'; moves: string
  players: { white: { user: { name: string } }; black: { user: { name: string } } }
}

function lichessGames(): LichessRecord[] {
  const games: LichessRecord[] = []
  for (let i = 0; i < lichess.total + extra(); i++) {
    const me = { user: { name: 'SlowLich' } }
    const them = { user: { name: 'Opp' + (i % 9) } }
    games.push({
      id: 'ls' + String(i).padStart(6, '0'), createdAt: BASE_TIME + i * 60_000, variant: 'standard', status: 'resign',
      moves: OPENINGS[i % OPENINGS.length], players: i % 2 === 0 ? { white: me, black: them } : { white: them, black: me },
    })
  }
  return games.reverse()
}

const encoder = new TextEncoder()

function lichessExport(lines: string[]): ReadableStream<Uint8Array> {
  let at = 0
  let done = false
  lichess.requests++
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const hold = lichess.hold
      if (hold && at >= hold.at) await hold.open
      await sleep(lichess.every)
      if (done) return
      if (at >= lichess.failAt) {
        done = true
        // What a dropped connection looks like to fetch.
        controller.error(new TypeError('network error'))
        return
      }
      let limit = lines.length
      if (hold && at < hold.at) limit = Math.min(limit, hold.at)
      limit = Math.min(limit, lichess.failAt)
      const end = Math.min(at + lichess.chunk, limit)
      controller.enqueue(encoder.encode(lines.slice(at, end).map((line) => line + '\n').join('')))
      lichess.sent += end - at
      at = end
      if (at >= lines.length) {
        done = true
        lichess.finished++
        controller.close()
      }
    },
    cancel() {
      if (done) return
      done = true
      lichess.cancelled++
    },
  })
}

// ---- Chess.com: six monthly archives, one at a time --------------------------------------

const chesscom = {
  months: ['2026/01', '2026/02', '2026/03', '2026/04', '2026/05', '2026/06'],
  perMonth: 40,
  delay: 60,
  /** Waits before serving another month once this many were served. */
  hold: null as Gate | null,
  served: 0,
  requests: 0,
}

function chesscomGames(month: string) {
  const [year, number] = month.split('/').map(Number)
  const games = []
  for (let k = 0; k < chesscom.perMonth; k++) {
    const mine = k % 2 === 0
    const opponent = 'Rival' + (k % 7)
    const [white, black] = mine ? ['SlowCC', opponent] : [opponent, 'SlowCC']
    const chess = new Chess()
    const sans = OPENINGS[k % OPENINGS.length].split(' ')
    let movetext = ''
    sans.forEach((san, i) => {
      chess.move(san)
      movetext += (i % 2 ? '' : `${i / 2 + 1}. `) + san + ' '
    })
    const result = mine ? '1-0' : '0-1'
    const end = Date.UTC(year, number - 1, 1) + (k + 1) * 3_600_000
    const url = 'https://www.chess.com/game/live/' + (900000000000 + year * 100000 + number * 1000 + k)
    const pgn = [
      '[Event "Live Chess"]', '[Site "Chess.com"]', `[Date "${new Date(end).toISOString().slice(0, 10).replaceAll('-', '.')}"]`,
      '[Round "-"]', `[White "${white}"]`, `[Black "${black}"]`, `[Result "${result}"]`, `[CurrentPosition "${chess.fen()}"]`,
      '[TimeControl "180"]', `[Termination "${mine ? white : black} won by resignation"]`, `[Link "${url}"]`, '',
      movetext + result, '',
    ].join('\n')
    games.push({
      url, pgn, time_control: '180', end_time: end / 1000, rated: true, fen: chess.fen(), time_class: 'blitz', rules: 'chess',
      white: { rating: 1500, result: mine ? 'win' : 'resigned', username: white },
      black: { rating: 1500, result: mine ? 'resigned' : 'win', username: black },
    })
  }
  return games
}

let offline = 0
const realFetch = window.fetch.bind(window)
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init)
  const url = new URL(request.url)
  if (url.origin === location.origin) return realFetch(input, init)
  if (sessionStorage.getItem(OFFLINE)) {
    offline++
    throw new TypeError('Failed to fetch')
  }
  if (url.origin === 'https://lichess.org') {
    const user = /^\/api\/games\/user\/([^/]+)$/.exec(url.pathname)
    if (!user || decodeURIComponent(user[1]).toLowerCase() !== 'slowlich') {
      unexpected.push(url.href)
      return new Response('Not found', { status: 404 })
    }
    const since = Number(url.searchParams.get('since') ?? -Infinity)
    const until = Number(url.searchParams.get('until') ?? Infinity)
    const color = url.searchParams.get('color') as 'white' | 'black' | null
    const lines = lichessGames()
      .filter((g) => g.createdAt >= since && g.createdAt <= until && (!color || g.players[color].user.name === 'SlowLich'))
      .map((g) => JSON.stringify(g))
    return new Response(lichessExport(lines), { headers: { 'Content-Type': 'application/x-ndjson' } })
  }
  if (url.origin === 'https://api.chess.com') {
    const path = /^\/pub\/player\/([^/]+)\/games\/(archives|\d{4}\/\d{2})$/.exec(url.pathname)
    if (!path || path[1].toLowerCase() !== 'slowcc') {
      unexpected.push(url.href)
      return new Response('{"message":"not found"}', { status: 404 })
    }
    chesscom.requests++
    if (path[2] === 'archives') {
      return Response.json({ archives: chesscom.months.map((month) => 'https://api.chess.com/pub/player/slowcc/games/' + month) })
    }
    const hold = chesscom.hold
    if (hold && chesscom.served >= hold.at) await abortable(hold.open, request.signal)
    await abortable(sleep(chesscom.delay), request.signal)
    chesscom.served++
    return Response.json({ games: chesscomGames(path[2]) })
  }
  unexpected.push(url.href)
  throw new TypeError('Failed to fetch')
}) as typeof fetch

// ---- the app -----------------------------------------------------------------------------

const SLOT = { color: 'w', id: 'cafe000000000001' } as const
const REVIEW = '#/games/white/' + SLOT.id
const LICHESS = { provider: 'lichess', username: 'SlowLich' } as const
const CHESSCOM = { provider: 'chesscom', username: 'SlowCC' } as const
type Site = 'lichess' | 'chesscom'

const card = (site: Site) => document.querySelector<HTMLElement>(`.account-card[data-provider=${site}]`)
const summary = (site: Site) => card(site)?.querySelector('.game-summary > span')?.textContent?.replace('⋯', '').trim() ?? ''
const status = (site: Site) => card(site)?.querySelector('[role=status]')?.textContent?.trim() ?? ''
const errorText = (site: Site) => card(site)?.querySelector('.error')?.textContent?.trim() ?? ''
const button = (site: Site, label: string) =>
  [...(card(site)?.querySelectorAll<HTMLButtonElement>('button') ?? [])].find((b) => b.textContent?.trim() === label)
const describe = (site: Site) => `${site}: "${summary(site)}" · status "${status(site)}" · error "${errorText(site)}" · buttons ` +
  [...(card(site)?.querySelectorAll('button') ?? [])].map((b) => b.textContent?.trim()).join('/')

async function app() {
  const slots = await import('../src/storage/slots')
  const accounts = await import('../src/practice/accountHistory')
  const kv = await waitFor(() => {
    try {
      return slots.store()
    } catch {
      return null
    }
  }, 'Storage did not open')
  return { kv, slots, accounts }
}
type App = Awaited<ReturnType<typeof app>>

async function openReview() {
  location.hash = REVIEW
  await waitFor(() => card('lichess') && card('chesscom'), 'Review did not open')
  // Each card first reads its saved games, unless it is showing a load.
  await waitFor(() => !status('lichess').startsWith('Reading') && !status('chesscom').startsWith('Reading'),
    () => 'Cards kept reading: ' + describe('lichess') + ' | ' + describe('chesscom'))
  await sleep(50)
}

async function leave() {
  location.hash = '#/practice'
  await waitFor(() => !card('lichess') && document.querySelector('.start-main'), 'Study did not open')
}

async function saved(a: App, site: Site) {
  return a.accounts.readAccount(a.kv, site === 'lichess' ? LICHESS : CHESSCOM)
}

async function clear(a: App, site: Site) {
  await a.accounts.removeAccount(a.kv, site === 'lichess' ? LICHESS : CHESSCOM)
}

async function shows(site: Site, text: string, ms = 30000) {
  await waitFor(() => summary(site) === text, () => `Expected "${text}". ` + describe(site), ms)
}

// ---- scenarios -----------------------------------------------------------------------------

type Scenario = (a: App) => Promise<void | 'reload'>

const scenarios: [string, Scenario][] = [
  ['seed', async ({ kv, slots }) => {
    const pgn = '[Event "Synthetic White"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O *\n'
    await slots.saveFile(kv, 'practice', SLOT, 'Synthetic White.pgn', pgn)
    await slots.saveSettings(kv, SLOT, { sound: false } as Parameters<typeof slots.saveSettings>[2])
    const { saveGameUsername } = await import('../src/storage/gameUsernames')
    saveGameUsername('lichess', LICHESS.username)
    saveGameUsername('chesscom', CHESSCOM.username)
    sessionStorage.setItem(EXTRA, '0')
  }],

  // The user's case: a long first load, Review left and opened again while it runs.
  ['lichess: leave during a first load and come back', async (a) => {
    await openReview()
    expect(summary('lichess') === 'Not loaded', 'Expected no saved games. ' + describe('lichess'))
    lichess.hold = gate(1500)
    button('lichess', 'Load all games')!.click()
    await shows('lichess', '1,500 games so far')
    const { requests, cancelled } = lichess
    await leave()
    await sleep(300)
    note(`after leaving: export cancelled ${lichess.cancelled - cancelled} time(s)`)
    await openReview()
    note('back in Review: ' + describe('lichess'))
    expect(lichess.cancelled === cancelled, 'Leaving Review cancelled the download. ' + describe('lichess'))
    expect(summary('lichess') === '1,500 games so far' && !!button('lichess', 'Cancel'),
      'Coming back did not show the running load. ' + describe('lichess'))
    expect(lichess.requests === requests, 'Coming back started another download')
    lichess.hold.release()
    await shows('lichess', '3,000 games')
    expect(!!button('lichess', 'Update games'), 'No Update button. ' + describe('lichess'))
    const history = await saved(a, 'lichess')
    expect(history?.games.length === 3000 && history.savedAt > 0 && history.complete, 'Not saved complete: ' + JSON.stringify(
      history && { games: history.games.length, savedAt: history.savedAt, complete: history.complete }))
  }],

  ['lichess: a finished load stays saved across navigation', async () => {
    if (summary('lichess') !== '3,000 games') {
      // Without leaving Review this time.
      button('lichess', 'Load all games')!.click()
      await shows('lichess', '3,000 games')
    }
    await leave()
    await openReview()
    expect(summary('lichess') === '3,000 games' && !!button('lichess', 'Update games'), 'Lost after navigation. ' + describe('lichess'))
  }],

  ['lichess: an update adds the new games', async () => {
    await openReview()
    sessionStorage.setItem(EXTRA, '120')
    button('lichess', 'Update games')!.click()
    await shows('lichess', '3,120 games')
    await waitFor(() => status('lichess') === '120 new games.', () => 'No new-game count. ' + describe('lichess'))
  }],

  // A reload stops an update. The next visit gets the new games by itself.
  ['lichess: reload during an update', async () => {
    sessionStorage.setItem(EXTRA, '200')
    lichess.hold = gate(40)
    button('lichess', 'Update games')!.click()
    await waitFor(() => lichess.sent >= 40 && !!button('lichess', 'Cancel'), () => 'Update did not start. ' + describe('lichess'))
    return 'reload'
  }],
  ['lichess: after the reload, the earlier save is intact and the new games come by themselves', async (a) => {
    await openReview()
    expect((await saved(a, 'lichess'))!.games.length >= 3120, 'The reload during an update lost saved games')
    let said = ''
    await waitFor(() => {
      said ||= status('lichess') + errorText('lichess')
      return summary('lichess') === '3,200 games'
    }, () => 'The new games did not come. ' + describe('lichess'))
    await sleep(300)
    said ||= status('lichess') + errorText('lichess')
    expect(!said && !!button('lichess', 'Update games'), 'The check on opening was not silent: ' + said)
    expect(lichess.requests === 1 && lichess.sent < 100, `It asked for more than the new games: ${lichess.requests} requests, ${lichess.sent} games`)
    sessionStorage.setItem(OFFLINE, '1')
    return 'reload'
  }],
  ['both: without a connection, opening the page shows no error', async () => {
    await openReview()
    await waitFor(() => offline > 0, 'Nothing was asked for on opening')
    await sleep(500)
    for (const site of ['lichess', 'chesscom'] as const)
      expect(!status(site) && !errorText(site), 'Being offline was shown as a problem. ' + describe(site))
    expect(summary('lichess') === '3,200 games', 'Offline: ' + describe('lichess'))
    sessionStorage.removeItem(OFFLINE)
  }],

  // The load ends while Review is closed: its games are saved, and shown on return.
  ['lichess: a first load finishes while Review is closed', async (a) => {
    await leave()
    await clear(a, 'lichess')
    await openReview()
    expect(summary('lichess') === 'Not loaded', 'Saved games were not removed. ' + describe('lichess'))
    lichess.hold = gate(500)
    button('lichess', 'Load all games')!.click()
    await shows('lichess', '500 games so far')
    const { finished, cancelled } = lichess
    await leave()
    lichess.hold.release()
    // Polling can read one side's index before and the other after the save's single
    // transaction (readAccount reads them separately): wait for the whole history.
    const history = await waitFor(async () => {
      if (lichess.cancelled > cancelled && lichess.finished === finished) return 'cancelled'
      const h = await saved(a, 'lichess')
      return h?.savedAt && h.games.length === 3200 ? h : null
    }, 'The load neither finished nor stopped')
    expect(typeof history !== 'string', 'The download was cancelled when Review closed')
    expect(history.games.length === 3200 && history.complete, 'Saved while away: ' + history.games.length)
    await openReview()
    expect(summary('lichess') === '3,200 games' && !!button('lichess', 'Update games'), 'Return: ' + describe('lichess'))
  }],

  // A dropped connection while Review is closed: the games so far are saved, the
  // return says so, and the next load gets the others.
  ['lichess: the connection drops while Review is closed', async (a) => {
    await leave()
    await clear(a, 'lichess')
    await openReview()
    lichess.hold = gate(600)
    lichess.failAt = 1000
    button('lichess', 'Load all games')!.click()
    await shows('lichess', '600 games so far')
    const { cancelled } = lichess
    await leave()
    lichess.hold.release()
    const history = await waitFor(async () => {
      const h = await saved(a, 'lichess')
      return h?.savedAt && h.games.length === 1000 ? h : lichess.cancelled > cancelled ? 'cancelled' : null
    }, 'Nothing was saved after the connection dropped')
    expect(typeof history !== 'string', 'The download was cancelled when Review closed')
    expect(history.games.length === 1000 && !history.complete, 'Saved after the drop: ' + history.games.length)
    lichess.failAt = Infinity
    await openReview()
    note('back after the drop: ' + describe('lichess'))
    expect(summary('lichess') === '1,000 games so far', 'Return: ' + describe('lichess'))
    expect(errorText('lichess') === 'Couldn’t reach Lichess. Check your connection, or use a PGN file. The games so far are saved.',
      'How it stopped was not shown. ' + describe('lichess'))
    lichess.hold = null
    const { sent } = lichess
    button('lichess', 'Load all games')!.click()
    await shows('lichess', '3,200 games')
    expect(lichess.sent - sent < 2300, 'It started over: ' + (lichess.sent - sent) + ' games')
    expect((await saved(a, 'lichess'))?.complete, 'The second load did not complete the history')
  }],

  ['lichess: Cancel during a first load keeps the games so far', async (a) => {
    await leave()
    await clear(a, 'lichess')
    await openReview()
    lichess.hold = gate(400)
    const cancelled = lichess.cancelled
    button('lichess', 'Load all games')!.click()
    await shows('lichess', '400 games so far')
    button('lichess', 'Cancel')!.click()
    await waitFor(() => status('lichess') === 'Stopped. The games so far are saved.', () => 'No cancel message. ' + describe('lichess'))
    lichess.hold.release()
    expect(lichess.cancelled === cancelled + 1, 'The download did not stop')
    const history = await saved(a, 'lichess')
    expect(history?.games.length === 400 && !history.complete, 'Saved after Cancel: ' + history?.games.length)
    expect(!!button('lichess', 'Load all games'), 'Cannot load again. ' + describe('lichess'))
  }],

  // The page is closed in the middle of a first load: what it saved until then stays.
  ['lichess: reload during a first load', async (a) => {
    await leave()
    await clear(a, 'lichess')
    await openReview()
    lichess.every = 150
    button('lichess', 'Load all games')!.click()
    const history = await waitFor(() => saved(a, 'lichess'), 'Nothing was saved during the load', 12000)
    expect(!history.complete && history.games.length < 3200, 'Saved during the load: ' + history.games.length)
    sessionStorage.setItem(SAVED, String(history.games.length))
    return 'reload'
  }],
  ['lichess: after the reload, the load goes on by itself', async (a) => {
    const before = Number(sessionStorage.getItem(SAVED))
    lichess.hold = gate(100)
    await openReview()
    await waitFor(() => !!button('lichess', 'Cancel') && status('lichess').startsWith('Lichess ·'), () => 'It did not go on. ' + describe('lichess'))
    expect(summary('lichess').endsWith(' games so far'), 'While it goes on: ' + describe('lichess'))
    lichess.hold.release()
    await shows('lichess', '3,200 games')
    note(`${before} games saved before the reload, ${lichess.sent} sent after it`)
    expect(lichess.sent <= 3200 - before + 100, `It started over: ${before} saved, ${lichess.sent} sent`)
    expect((await saved(a, 'lichess'))?.complete, 'The load that went on did not complete the history')
  }],

  ['chesscom: leave during a first load and come back', async (a) => {
    await leave()
    await clear(a, 'chesscom')
    await openReview()
    expect(summary('chesscom') === 'Not loaded', 'Expected no saved Chess.com games. ' + describe('chesscom'))
    chesscom.hold = gate(2)
    chesscom.served = 0
    button('chesscom', 'Load all games')!.click()
    await shows('chesscom', '80 games so far')
    // The archive index and three months, the third one held.
    await waitFor(() => chesscom.requests >= 4, 'The held month was never requested')
    const requests = chesscom.requests
    await leave()
    await sleep(300)
    await openReview()
    note('back in Review: ' + describe('chesscom'))
    expect(summary('chesscom') === '80 games so far' && !!button('chesscom', 'Cancel'),
      'Coming back did not show the running Chess.com load. ' + describe('chesscom'))
    expect(chesscom.requests === requests, 'Coming back started another Chess.com download')
    chesscom.hold.release()
    await shows('chesscom', '240 games')
  }],

  ['chesscom: a first load finishes while Review is closed', async (a) => {
    await leave()
    await clear(a, 'chesscom')
    await openReview()
    chesscom.hold = gate(1)
    chesscom.served = 0
    button('chesscom', 'Load all games')!.click()
    await shows('chesscom', '40 games so far')
    await leave()
    chesscom.hold.release()
    const history = await waitFor(async () => {
      const h = await saved(a, 'chesscom')
      return h?.savedAt && h.games.length === 240 ? h : null
    }, 'The Chess.com load did not save while Review was closed', 15000).catch(() => null)
    expect(history?.games.length === 240 && history.complete, 'Chess.com saved while away: ' + history?.games.length)
    await openReview()
    expect(summary('chesscom') === '240 games', 'Return: ' + describe('chesscom'))
  }],

  ['chesscom: an update finds no new games', async () => {
    await openReview()
    if (summary('chesscom') !== '240 games') {
      button('chesscom', 'Load all games')!.click()
      await shows('chesscom', '240 games')
    }
    button('chesscom', 'Update games')!.click()
    await waitFor(() => status('chesscom') === 'No new games.', () => 'Update: ' + describe('chesscom'))
    expect(summary('chesscom') === '240 games', 'After update: ' + describe('chesscom'))
  }],

  // Deleting all data in this tab while a load runs in the background: the load can't write after it.
  ['delete all data while a load runs in the background', async (a) => {
    await leave()
    await clear(a, 'lichess')
    await openReview()
    lichess.hold = gate(300)
    button('lichess', 'Load all games')!.click()
    await shows('lichess', '300 games so far')
    const { finished, cancelled } = lichess
    await leave()
    const { deleteAllData } = await import('../src/storage/reset')
    const { storageGuard } = await import('../src/storage/slots')
    const { browserLocalStore } = await import('../src/storage/registry')
    const guard = storageGuard()
    await deleteAllData(guard.changes, browserLocalStore(), () => guard.announce('deleted'))
    lichess.hold.release()
    await waitFor(() => lichess.finished > finished || lichess.cancelled > cancelled,
      'The background load neither finished nor stopped', 20000)
    note(lichess.finished > finished ? 'the background download finished after the deletion' : 'the background download stopped')
    // Its save, attempted after the download, must fail: nothing reappears.
    for (let i = 0; i < 20; i++) {
      expect(!(await saved(a, 'lichess')), 'A background load wrote games after Delete all data')
      await sleep(100)
    }
    const keys = (await a.kv.keys()).filter((key) => key.toLowerCase().includes('slowlich'))
    expect(keys.length === 0, 'Saved games after Delete all data: ' + keys.join(', '))
  }],
]

// ---- the run -------------------------------------------------------------------------------

function drop(name: string) {
  return new Promise<void>((resolve, reject) => {
    const req = factory.deleteDatabase(name)
    req.onsuccess = () => resolve()
    req.onerror = () => reject(req.error)
  })
}

async function run() {
  if (fresh) {
    for (const { name } of await factory.databases()) if (name?.startsWith(PREFIX)) await drop(name)
    localStorage.clear()
    history.replaceState(null, '', location.pathname + location.search + '#/practice')
  }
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
  await import('../src/main')
  const a = await app()
  check(a.kv.persistent, 'Expected the test database, not temporary storage')
  let step = Number(sessionStorage.getItem(STEP) ?? 0)
  for (; step < scenarios.length; step++) {
    const [name, scenario] = scenarios[step]
    note('— ' + name)
    sessionStorage.setItem(STEP, String(step + 1))
    lichess.hold = null
    chesscom.hold = null
    try {
      if (await scenario(a) === 'reload') {
        note('reloading')
        location.reload()
        return 'reloading'
      }
    } catch (error) {
      if (!(error instanceof Unmet)) throw new Error(`${name}: ${(error as Error).message}`)
      ;(lichess.hold as Gate | null)?.release()
      ;(chesscom.hold as Gate | null)?.release()
      // Let a load that is still running end before the next scenario.
      await sleep(400)
      for (const site of ['lichess', 'chesscom'] as const) button(site, 'Cancel')?.click()
      await sleep(400)
    }
  }
  check(!unexpected.length, 'Unexpected requests: ' + unexpected.join(', '))
  // The app keeps its connection open, which blocks the deletion: the next run deletes it.
  void drop(TEST_DB).catch(() => {})
  return 'done'
}

const result = document.querySelector('#result')!
run().then(
  (state) => {
    if (state !== 'done') return
    const text = failed.length ? `OBSERVED — ${failed.length} unmet: ${failed.join(' | ')}` : 'PASS — saved-game load state tests'
    document.title = result.textContent = text
  },
  (error: Error) => {
    document.title = result.textContent = `FAIL — ${error.message}`
    console.error(error)
  },
)
