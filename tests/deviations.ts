// Open /tests/deviations.html on the Vite dev server. Synthetic data only: storage is
// temporary (IndexedDB is refused, localStorage is absent), Lichess and Chess.com are a
// stubbed fetch and Stockfish is a scripted worker. Nothing here reads or writes real
// browser data. Covers saved games, a pasted PGN and a Chess.com custom search.

import { Chess } from 'chess.js'

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

async function waitFor(test: () => unknown, message: string, ms = 5000) {
  const deadline = performance.now() + ms
  while (!test()) {
    check(performance.now() < deadline, message)
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
}

function button(label: string, scope: Element = document.querySelector('#root')!) {
  const found = Array.from(scope.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)
  check(found instanceof HTMLButtonElement, `Missing button ${label}`)
  return found
}

function checkWidth() {
  check(document.documentElement.scrollWidth <= window.innerWidth, 'Page scrolls horizontally')
}

function choose(select: HTMLSelectElement, value: string) {
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

function type(area: HTMLTextAreaElement, value: string): void
function type(input: HTMLInputElement, value: string): void
function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value)
  field.dispatchEvent(new Event('input', { bubbles: true }))
}

const metrics: Record<string, unknown>[] = []
;(window as unknown as { __metrics: unknown }).__metrics = metrics

/** Board first: on a phone the board comes before the summary and the list, and on any
 * screen the whole board is visible when the view opens, with its position controls below it.
 * Controls must not be covered.
 * Tablets: with the filter column (saved games) up to 1080px wide, the view is one column
 * like a phone's; otherwise the summary and details sit beside the board, one under the
 * other without a gap. */
async function checkLayout(phase: string, phone: boolean) {
  const view = document.querySelector('.deviation-view')!
  const board = view.querySelector('.position-diagram')!.getBoundingClientRect()
  const nav = view.querySelector('.position-nav')!.getBoundingClientRect()
  const summary = view.querySelector('.deviation-summary')!.getBoundingClientRect()
  const ranking = view.querySelector('.position-ranking')!.getBoundingClientRect()
  const info = view.querySelector('.deviation-info')!.getBoundingClientRect()
  const filters = !!view.closest('.review-workspace[data-filters]')
  // From 1000px every Review board shares the desktop columns: the details beside the board.
  const stacked = phone || (filters && innerWidth < 1000)
  const gap = Math.round(info.top - summary.bottom)
  metrics.push({
    phase, phone, stacked, filters, innerHeight, innerWidth, scrollY: Math.round(scrollY),
    navTop: Math.round(nav.top), boardTop: Math.round(board.top), boardBottom: Math.round(board.bottom),
    boardLeft: Math.round(board.left), boardRight: Math.round(board.right), boardWidth: Math.round(board.width),
    summaryTop: Math.round(summary.top), summaryBottom: Math.round(summary.bottom), infoTop: Math.round(info.top),
    rankingTop: Math.round(ranking.top), summaryToInfo: gap, viewWidth: Math.round(view.getBoundingClientRect().width),
    overflowX: document.documentElement.scrollWidth - innerWidth,
  })
  check(document.documentElement.scrollWidth <= innerWidth + 1, `${phase}: the page scrolls sideways`)
  check(board.top >= 0 && board.bottom <= innerHeight + 1, `${phase}: board not fully visible on entry (${Math.round(board.top)}–${Math.round(board.bottom)} of ${innerHeight})`)
  // Lichess-style: the board first, its position controls right below it.
  // On a phone a search's summary comes first and this page adds its own lines above the app,
  // so the controls may start below the fold: they must still fit on one screen with the board.
  check(nav.top >= board.bottom - 1 && (phone ? nav.bottom - board.top <= innerHeight : nav.bottom <= innerHeight + 1),
    `${phase}: position controls not right below the board`)
  if (stacked) {
    check(board.bottom <= summary.top + 1 && summary.bottom <= info.top + 1 && info.bottom <= ranking.top + 1,
      `${phase}: one-column order is not board, summary, details, positions`)
  } else {
    check(summary.left >= board.right - 1 && info.left >= board.right - 1, `${phase}: summary and details not beside the board`)
    check(gap >= 0 && gap <= 24, `${phase}: ${gap}px between the summary and the details`)
  }
  // Every control is the topmost element at its centre once scrolled to.
  const controls = [
    ...view.querySelectorAll<HTMLElement>('.position-nav .btn, .deviation-engine button, .deviation-engine select'),
    view.querySelector<HTMLElement>('.position-ranking input[type=checkbox]')!,
    view.querySelector<HTMLElement>('.add-response button')!,
    view.querySelector<HTMLElement>('.deviation-ranking, .departure-groups .game-row')!,
  ].filter(Boolean)
  const y = scrollY
  for (const control of controls) {
    control.scrollIntoView({ block: 'center', inline: 'nearest' })
    const box = control.getBoundingClientRect()
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
    check(top && (top === control || control.contains(top) || top.contains(control) && top.tagName === 'LABEL'),
      `${phase}: ${control.textContent?.trim() || control.tagName} is covered by ${top?.className || top?.tagName}`)
  }
  window.scrollTo(0, y)
}

/** Lets an outside driver take a screenshot. Without one, carries on at once. */
async function snap(name: string) {
  const w = window as unknown as { __driver?: boolean; __snap?: string | null }
  if (!w.__driver) return
  w.__snap = name
  await waitFor(() => w.__snap === null, 'Screenshot ' + name + ' timed out', 20000)
}

// ---- a scripted Stockfish ---------------------------------------------------------------

const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ')

function after(sans: string[]) {
  const chess = new Chess()
  for (const san of sans) chess.move(san)
  return key(chess.fen())
}

// Side-to-move scores (all positions here have you, White, to move): centipawns, or
// 'mate N'. In lenient mode, other positions score 0 with the first legal move as best.
type Value = number | `mate ${number}` | `mate -${number}`
const SCORES: Record<string, { moves: Record<string, Value>; best: [string, Value] }> = {
  [after(['e4', 'e5', 'Nf3', 'd6'])]: { moves: { d2d4: 45, f1c4: 35 }, best: ['d2d4', 45] },
  [after(['e4', 'e5', 'Nf3', 'd6', 'd4', 'exd4'])]: { moves: { d1d4: 20 }, best: ['f3d4', 40] },
  [after(['e4', 'e5', 'Nf3', 'd6', 'd4', 'exd4', 'Qxd4', 'Nc6'])]: { moves: { d4d1: -80 }, best: ['d4e3', 30] },
  [after(['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Nf6'])]: { moves: { f3g5: -120 }, best: ['d2d3', 20] },
  [after(['e4', 'e5', 'Nf3', 'd6', 'd4', 'Bg4'])]: { moves: { d4e5: 60 }, best: ['d4e5', 60] },
  [after(['e4', 'c5', 'Nf3', 'Nc6'])]: { moves: { d2d4: 30 }, best: ['d2d4', 30] },
  [after(['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4'])]: { moves: { f3d4: 25 }, best: ['f3d4', 25] },
  // Missing a (scripted) forced mate is a mistake without a pawn value.
  [after(['e4', 'e5', 'Nf3', 'f6'])]: { moves: { f3e5: 150 }, best: ['f1c4', 'mate 5'] },
}

const rank = (v: Value) => typeof v === 'number' ? v : Number(v.slice(5)) > 0 ? 1e6 - Number(v.slice(5)) : -1e6 - Number(v.slice(5))
const uciScore = (v: Value) => typeof v === 'number' ? 'cp ' + v : v

const engine = {
  hold: false,
  lenient: false,
  searches: [] as string[],
  workers: [] as FakeStockfish[],
}

class FakeStockfish {
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  private fen = ''
  private multipv = 1
  private pending: { fen: string; go: string } | null = null
  private closed = false
  constructor(readonly url: string) {
    engine.workers.push(this)
  }
  postMessage(cmd: string) {
    setTimeout(() => this.handle(cmd), 2)
  }
  terminate() {
    this.closed = true
  }
  private say(text: string) {
    if (!this.closed) this.onmessage?.({ data: text })
  }
  private handle(cmd: string) {
    if (cmd === 'uci') this.say('id name FakeFish 1\nuciok')
    else if (cmd === 'isready') this.say('readyok')
    else if (cmd.startsWith('setoption name MultiPV value ')) this.multipv = Number(cmd.split(' ').at(-1))
    else if (cmd.startsWith('position fen ')) this.fen = cmd.slice('position fen '.length)
    else if (cmd.startsWith('go ')) {
      this.pending = { fen: this.fen, go: cmd }
      engine.searches.push(cmd + ' @ ' + key(this.fen))
      if (!engine.hold) this.answer()
    } else if (cmd === 'stop' && this.pending) {
      this.pending = null
      this.say('bestmove 0000')
    }
  }
  answer() {
    const job = this.pending
    if (!job) return
    this.pending = null
    const depth = Number(/depth (\d+)/.exec(job.go)![1])
    let entry = SCORES[key(job.fen)]
    if (!entry && engine.lenient) {
      const first = new Chess(job.fen).moves({ verbose: true })[0]
      entry = { moves: {}, best: [first.from + first.to + (first.promotion ?? ''), 0] }
    }
    check(entry, 'Searched an unexpected position ' + job.fen)
    const searchmoves = /searchmoves (.*)$/.exec(job.go)?.[1].split(' ')
    if (searchmoves) {
      check(searchmoves.length === this.multipv, 'MultiPV does not match the candidate moves')
      const lines = searchmoves.map((m) => [m, entry.moves[m] ?? 0] as const).sort((a, b) => rank(b[1]) - rank(a[1]))
      lines.forEach(([m, v], i) => this.say(`info depth ${depth} seldepth ${depth} multipv ${i + 1} score ${uciScore(v)} nodes 1 pv ${m}`))
      this.say('bestmove ' + lines[0][0])
    } else {
      this.say(`info depth ${depth} seldepth ${depth} multipv 1 score ${uciScore(entry.best[1])} nodes 1 pv ${entry.best[0]}`)
      this.say('bestmove ' + entry.best[0])
    }
  }
  static release() {
    engine.hold = false
    for (const w of engine.workers) w.answer()
  }
}

// ---- games ------------------------------------------------------------------------------

const when = Date.parse('2025-06-01T12:00:00Z')
const GAMES: [string, string][] = [
  ['devgame1', 'e4 e5 Nf3 d6 d4 exd4 Qxd4 Nc6 Qd1 Nf6'],
  ['devgame2', 'e4 e5 Nf3 d6 Bc4 Nf6 Ng5 d5'],
  ['devgame3', 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4'],
  ['devgame4', 'e4 e5 Bc4 Nf6'],
  ['devgame5', 'e4 e5 Nf3 Nc6 Bb5 a6'],
  ['devgame6', 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6'],
  ['devgame7', 'e4 e5 Nf3 d6 d4 Bg4 dxe5'],
]

// A pasted PGN: Lichess and Chess.com ids in Site/Link headers, a game without one, a
// game that returns to your repertoire and deviates again, and a missed (scripted) mate.
const header = (tags: Record<string, string>) => Object.entries(tags).map(([k, v]) => `[${k} "${v}"]`).join('\n')
const PGN = [
  header({ Event: 'P1', Site: 'https://lichess.org/pgnlich1', White: 'Fixture', Black: 'Rival1', UTCDate: '2025.06.02', UTCTime: '09:00:00' }) +
    '\n\n1. e4 e5 2. Nf3 d5 3. exd5 e4 4. Qe2 Nf6 5. d3 *',
  header({ Event: 'P2', Site: 'https://www.chess.com/game/live/1234567', White: 'Fixture', Black: 'Rival2', Date: '2025.06.03' }) +
    '\n\n1. e4 e5 2. Nf3 f6 3. Nxe5 fxe5 4. Qh5+ Ke7 5. Qxe5+ *',
  header({ Event: 'P3', Link: 'https://www.chess.com/game/daily/7654321', White: 'Fixture', Black: 'Rival3', Date: '2025.06.04' }) +
    '\n\n1. e4 Nc6 2. Nf3 e5 3. Bb5 Nf6 4. O-O Nxe4 5. Re1 *',
  header({ Event: 'P4', White: 'Fixture', Black: 'Rival4', Date: '2025.06.05' }) +
    '\n\n1. e4 e5 2. Nf3 d5 3. exd5 Qxd5 4. Nc3 *',
].join('\n\n') + '\n'

// A Chess.com custom search: one live and one daily game.
const CC = 'https://api.chess.com/pub/player/fixture/games/'
const ccGame = (url: string, time: number, black: string, moves: string) => ({
  url, end_time: time / 1000, rules: 'chess', white: { username: 'Fixture' }, black: { username: black },
  pgn: `[Date "2025.06.01"]\n[White "Fixture"]\n[Black "${black}"]\n\n${moves} 1-0`,
})
const CC_GAMES = [
  ccGame('https://www.chess.com/game/live/2223334445', when + 3_600_000, 'Rival5', '1. e4 e5 2. Nf3 Nf6 3. Nxe5 d6 4. Nf3'),
  ccGame('https://www.chess.com/game/daily/88', when + 1_800_000, 'Rival6', '1. e4 c5 2. Nf3 e6 3. d4'),
]

const BOOK = '[Event "Main"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *\n\n[Event "Sicilian"]\n\n1. e4 c5 2. Nf3 d6 *\n'

async function run() {
  const request: { onerror?: () => void } = {}
  Object.defineProperty(window, 'indexedDB', { value: { open: () => request } })
  Object.defineProperty(window, 'localStorage', { value: null })
  Object.defineProperty(navigator, 'storage', { value: undefined })
  Object.defineProperty(window, 'Worker', { value: FakeStockfish })
  history.replaceState(null, '', '#/practice')
  await import('../src/main')
  const { store, saveFile, saveProgress, readText, readProgress, readMeta } = await import('../src/storage/slots')
  await waitFor(() => request.onerror, 'Database open did not start')
  request.onerror!()
  await waitFor(() => document.querySelector('.import-panel'), 'Temporary library did not open')
  const kv = store()
  check(!kv.persistent, 'Expected temporary storage')

  const slot = { color: 'w', id: 'dead00000000beef' } as const
  await saveFile(kv, 'practice', slot, 'Mine.pgn', BOOK)
  const progress = { 'x|y': { stage: 2, due: when, right: 3, wrong: 1, last: when } }
  await saveProgress(kv, slot, progress, { savedAt: when, moves: [1] })
  const meta = await readMeta(kv, 'practice', slot)

  const { saveGameUsername } = await import('../src/storage/gameUsernames')
  saveGameUsername('lichess', 'Fixture')
  saveGameUsername('chesscom', 'Fixture')
  const fetchBefore = window.fetch
  let downloads = 0
  const chessCom: string[] = []
  window.fetch = async (input, init) => {
    const { url } = new Request(input, init)
    if (url === CC + 'archives') {
      chessCom.push(url)
      return Response.json({ archives: [CC + '2025/06'] })
    }
    if (url === CC + '2025/06') {
      chessCom.push(url)
      return Response.json({ games: CC_GAMES })
    }
    downloads++
    check(url.startsWith('https://lichess.org/api/games/user/fixture?'), 'Unexpected request ' + url)
    return new Response(GAMES.map(([id, moves], i) => JSON.stringify({
      id, createdAt: when + i * 60_000, variant: 'standard', status: 'resign', moves,
      players: { white: { user: { name: 'Fixture' } }, black: { user: { name: 'Opponent' + (i + 1) } } },
    })).join('\n'))
  }

  try {
    location.hash = '#/games/white/' + slot.id
    const provider = () => document.querySelector('.account-card[data-provider=lichess]')!
    await waitFor(() => provider() && !button('Load all games', provider()).disabled, 'Missing saved game setup')
    const phone = matchMedia('(max-width: 800px)').matches
    const filters = () => document.querySelector<HTMLElement>('.review-filters')!
    const modes = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.review-filters .comparison-mode button'))
    check(modes().map((b) => b.textContent).join('|') === 'Last few encounters|First departure|Opponent deviations',
      'Missing the opponent deviation mode')
    button('Opponent deviations', filters()).click()
    await waitFor(() => modes()[2].ariaPressed === 'true', 'Mode did not switch')
    check(!document.querySelector('.game-mode'), 'Quiz mode offered for opponent deviations')
    const windowSelect = () => document.querySelector<HTMLSelectElement>('.reply-settings select')!
    check(windowSelect().value === '3' && windowSelect().selectedOptions[0].textContent === '3 (default)', 'Wrong default window')
    check(document.querySelector('.reply-settings')!.textContent!.includes('Only your own moves, not your opponent’s'), 'Window units unclear')
    check(downloads === 0, 'Downloaded before the user asked')
    button('Load all games', provider()).click()

    const summary = () => document.querySelector<HTMLElement>('.deviation-summary')!
    const text = () => summary()?.innerText.replace(/\s+/g, ' ') ?? ''
    await waitFor(() => text().includes('4 games where your opponent left your repertoire first · 4 deviations at 2 positions '),
      'Wrong deviation count: ' + text())
    await checkLayout('saved', phone)
    check(Number(downloads) === 1, 'Expected one download')
    const method = summary()
    check(method.textContent!.includes('Not counted: 1 game where you left your repertoire first, 1 where your line had ended, 1 that stayed in it'),
      'Wrong exclusions: ' + method.textContent)
    check(method.textContent!.includes('More than 1.00 pawn worse is a mistake'), 'Missing threshold')
    check(!summary().querySelector('details'), 'The long method text is back')

    // The position on screen is scored by itself; the other one waits for the user.
    await waitFor(() => text().includes('5 of 7 positions scored'), 'Viewed position was not scored: ' + text())
    check(text().includes('2 games with a mistake · 1 not scored yet') && text().includes('Checks your next 3 moves after each deviation'), 'Wrong mistake count: ' + text())
    const searches = engine.searches.length
    await new Promise((resolve) => setTimeout(resolve, 150))
    check(engine.searches.length === searches, 'Engine kept working past the viewed position')

    const rows = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.deviation-board .departure-groups .game-row'))
    check(rows().length === 2 && rows()[0].innerText.includes('1.e4 e5 2.Nf3 d6') && rows()[0].innerText.includes('3 games'),
      'Wrong ranked positions')
    check(rows()[0].innerText.includes('2 mistakes'), 'Missing mistakes on the ranked row')
    const info = () => document.querySelector<HTMLElement>('.deviation-info')!
    check(/Opponent\s+2…d6/.test(info().innerText) && /Prep\s/.test(info().innerText), 'Missing deviation explanation')
    check(info().querySelector('.prepared-move')?.textContent === '2…Nc6', 'Missing prepared move')
    check(info().innerText.includes('not scored'), 'Must not judge the opponent move')
    const games = () => Array.from(info().querySelectorAll<HTMLElement>('.dev-game'))
    check(games().length === 3, 'Expected three games for 2…d6')
    const byId = (id: string) => games().find((g) => g.querySelector<HTMLAnchorElement>('a')?.href === 'https://lichess.org/' + id)!
    for (const id of ['devgame1', 'devgame2', 'devgame7']) {
      const link = byId(id)?.querySelector('a')
      check(link && link.target === '_blank' && link.rel.includes('noopener'), 'Missing safe source link for ' + id)
    }
    check(byId('devgame1').innerText.includes('Mistake on move 5'), 'Missed the third-move mistake')
    check(byId('devgame1').querySelector('.first-mistake')?.textContent?.startsWith('5.Qd1'), 'Wrong first mistake')
    check(byId('devgame2').innerText.includes('Mistake on move 4') && byId('devgame2').innerText.includes('game ended after 2 moves'),
      'Wrong second game verdict')
    check(byId('devgame7').innerText.includes('No mistake'), 'Clean game flagged')
    check(document.querySelector('.deviation-board .board[aria-label^="After 2…d6, White to move"]'), 'Board label missing')
    checkWidth()
    await snap('scored')

    // A batch can be stopped. Holding the engine keeps the search running until Stop.
    engine.hold = true
    button('Score all').click()
    await waitFor(() => text().includes('Scoring… 2 positions left in this batch.'), 'Batch did not start: ' + text())
    await waitFor(() => engine.searches.length > searches, 'Batch did not reach the engine')
    button('Stop').click()
    await waitFor(() => text().includes('5 of 7 positions scored.') && button('Score all'), 'Stop did not stop the batch')
    FakeStockfish.release()
    await new Promise((resolve) => setTimeout(resolve, 100))
    check(text().includes('5 of 7 positions scored.'), 'A stopped search produced a score')
    button('Score all').click()
    await waitFor(() => text().includes('All 7 positions scored.'), 'Batch did not finish')
    check(text().includes('2 games with a mistake Checks your next 3 moves after each deviation'), 'Wrong final count: ' + text())

    // The window counts your own moves.
    if (phone) button('Filters').click()
    choose(windowSelect(), '1')
    await waitFor(() => text().includes('0 games with a mistake Checks your next 1 move after each deviation'), 'Window 1: ' + text())
    choose(windowSelect(), '2')
    await waitFor(() => text().includes('1 game with a mistake Checks your next 2 moves after each deviation'), 'Window 2: ' + text())
    choose(windowSelect(), '3')
    await waitFor(() => text().includes('2 games with a mistake Checks your next 3 moves after each deviation'), 'Window 3: ' + text())
    if (phone) button('View board').click()

    // Keyboard and the mistakes filter.
    rows()[0].focus()
    rows()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    await waitFor(() => rows()[1].ariaPressed === 'true' && document.activeElement === rows()[1], 'Arrow keys did not move')
    check(document.querySelector('.position-nav strong')?.textContent === 'Position 2 of 2', 'Wrong position counter')
    check(rows()[1].innerText.includes('1.e4 c5 2.Nf3 Nc6') && info().innerText.includes('2…Nc6') && games().length === 1, 'Wrong second position')
    const only = document.querySelector<HTMLInputElement>('.deviation-board .position-ranking input[type=checkbox]')!
    only.click()
    await waitFor(() => rows().length === 1 && rows()[0].ariaPressed === 'true', 'Mistake filter failed')
    only.click()
    await waitFor(() => rows().length === 2, 'Could not clear the filter')
    rows()[0].click()
    await waitFor(() => rows()[0].ariaPressed === 'true', 'Could not reselect')

    // Adding a response: nothing changes until confirmed.
    const form = () => info().querySelector<HTMLFormElement>('.add-response form')!
    const radios = () => Array.from(form().querySelectorAll<HTMLLabelElement>('.dev-choices label'))
    check(radios().map((l) => l.textContent).join('|') === 'd4 Your move|Bc4 Your move|Another move',
      'Wrong response choices: ' + radios().map((l) => l.textContent).join('|'))
    check(form().innerText.includes('Repertoire: Mine'), 'Missing target repertoire')
    radios()[2].querySelector('input')!.click()
    await waitFor(() => form().querySelector('.dev-move-input'), 'Missing move field')
    type(form().querySelector<HTMLInputElement>('.dev-move-input')!, 'Qh8')
    button('Add to repertoire…', form()).click()
    await waitFor(() => info().querySelector('.add-response [role=alert]')?.textContent === 'Enter a legal move for this position.',
      'Illegal move accepted')
    radios()[0].querySelector('input')!.click()
    button('Add to repertoire…', form()).click()
    const dialog = () => document.querySelector<HTMLDialogElement>('dialog.ask[open]')
    await waitFor(() => dialog(), 'Missing confirmation')
    check(dialog()!.innerText.includes('Add this move to Mine?') && dialog()!.innerText.includes('3.d4') &&
      dialog()!.innerText.includes('Full line: 1.e4 e5 2.Nf3 d6 3.d4'), 'Confirmation does not say what changes')
    checkWidth()
    await snap('confirm')
    button('Cancel', dialog()!).click()
    await waitFor(() => !dialog() && info().querySelector('.add-response [role=status]')?.textContent === 'Nothing was changed.',
      'Cancel did not report')
    check(await readText(kv, 'practice', slot) === BOOK, 'Cancel changed the repertoire')

    button('Add to repertoire…', form()).click()
    await waitFor(() => dialog(), 'Missing second confirmation')
    button('Add move', dialog()!).click()
    await waitFor(() => document.querySelector('.review-notice')?.textContent?.startsWith('Added 2…d6 3.d4 to Mine. Games through this position now count as prepared.'),
      'Missing success notice')
    const saved = (await readText(kv, 'practice', slot))!
    check(saved.startsWith(BOOK.trimEnd() + '\n\n'), 'Existing chapters changed')
    check(saved.includes('[ChapterName "Added in Review · 2…d6 3.d4"]') && saved.trimEnd().endsWith('1. e4 e5 2. Nf3 d6 3. d4 *'),
      'Unexpected chapter: ' + saved)
    check(JSON.stringify(await readProgress(kv, slot)) === JSON.stringify(progress), 'Progress changed')
    check((await readMeta(kv, 'practice', slot))!.fileName === meta!.fileName, 'File name changed')
    await waitFor(() => text().includes('1 game where your opponent left your repertoire first · 1 deviation at 1 position '),
      'Review did not refresh: ' + text())
    check(summary().textContent!.includes('Not counted: 2 games where you left your repertoire first, 3 where your line had ended, 1 that stayed'),
      'Wrong exclusions after adding: ' + summary().textContent)
    check(Number(downloads) === 1, 'Adding a move downloaded games')
    checkWidth()
    await snap('added')

    // The same response again is reported, not duplicated: switch back to compare the
    // position, which is now prepared, through a fresh plan.
    const { planAddition } = await import('../src/practice/addResponse')
    const again = await planAddition(kv, slot, { before: after(['e4', 'e5', 'Nf3']), deviation: 'd6', response: 'd4' })
    check(again.kind === 'duplicate', 'Duplicate not detected')

    // Turning the engine off stops work and shows that nothing is being scored.
    button('Turn off Stockfish').click()
    await waitFor(() => text().includes('Stockfish is off.') && button('Turn on Stockfish'), 'Engine did not turn off')
    button('Turn on Stockfish').click()
    await waitFor(() => !text().includes('Stockfish is off.'), 'Engine did not turn on')

    // Leaving the mode releases the engine.
    if (filters().hidden) button('Filters').click()
    await waitFor(() => !filters().hidden, 'Filters did not open')
    button('First departure', filters()).click()
    await waitFor(() => !document.querySelector('.deviation-view'), 'Deviation view stayed mounted')
    const before = engine.searches.length
    await new Promise((resolve) => setTimeout(resolve, 100))
    check(engine.searches.length === before, 'Engine kept working after leaving the view')

    // ---- a pasted PGN ----------------------------------------------------------------
    engine.lenient = true
    location.hash = '#/games/white/' + slot.id + '/search'
    const setup = () => document.querySelector<HTMLFormElement>('form.game-input')!
    await waitFor(() => setup()?.querySelector('.import-choices'), 'Missing custom search setup')
    button('PGN', setup()).click()
    const formModes = () => Array.from(setup().querySelectorAll<HTMLButtonElement>('.comparison-mode button'))
    await waitFor(() => setup().querySelector('textarea') && formModes().length === 3, 'Missing the opponent mode for a PGN')
    button('Opponent deviations', setup()).click()
    await waitFor(() => formModes()[2].ariaPressed === 'true', 'PGN mode did not switch')
    check(!setup().querySelector('.game-mode'), 'Quiz offered for a PGN in opponent mode')
    check(setup().querySelector<HTMLSelectElement>('.reply-settings select')!.value === '3', 'Window not shared')
    type(setup().querySelector('textarea')!, PGN)
    button('Check PGN', setup()).click()
    const results = () => document.querySelector<HTMLElement>('.game-results')!
    await waitFor(() => results()?.querySelector('.game-player select'), 'Missing player choice')
    check(results().innerText.includes('Choose your player name to find opponent deviations.'), 'Missing name prompt')
    choose(results().querySelector<HTMLSelectElement>('.game-player select')!, 'Fixture')
    await waitFor(() => text().includes('4 games where your opponent left your repertoire first · 5 deviations at 4 positions '),
      'Wrong PGN count: ' + text())
    check(!results().querySelector('.game-mode') && !results().querySelector('.checked-games'), 'Departure views shown in opponent mode')
    await checkLayout('pgn', phone)
    const label = (r: HTMLElement) => r.querySelector('.position-label')!.textContent
    // Most games first, then newest; the two positions from one game keep a fixed order.
    check(rows().map(label).join(' | ') === '1.e4 e5 2.Nf3 d5 | 1.e4 Nc6 2.Nf3 e5 3.Bb5 Nf6 | 1.e4 Nc6 | 1.e4 e5 2.Nf3 f6',
      'Wrong PGN positions: ' + rows().map(label).join(' | '))
    const link = (href: string) => info().querySelector<HTMLAnchorElement>(`a[href="${href}"]`)
    const safe = (a: HTMLAnchorElement | null) => !!a && a.target === '_blank' && a.rel.includes('noopener') && a.rel.includes('noreferrer')
    check(games().length === 2 && safe(link('https://lichess.org/pgnlich1')), 'Missing Lichess link from the PGN')
    check(games().filter((g) => !g.querySelector('a')).length === 1, 'A game without an id must not link')
    await snap('pgn')

    // The game returns to your repertoire (3.Bb5 is prepared) and the opponent deviates again.
    const select = async (name: string) => {
      rows().find((r) => label(r) === name)!.click()
      await waitFor(() => rows().find((r) => label(r) === name)?.ariaPressed === 'true', 'Could not select ' + name)
    }
    await select('1.e4 Nc6')
    check(safe(link('https://www.chess.com/game/daily/7654321')), 'Missing Chess.com daily link')
    check(games()[0].innerText.includes('3.Bb5 (prep)') && games()[0].innerText.includes('a later deviation takes over after 2 moves'),
      'Window did not run into the repertoire: ' + games()[0].innerText)
    await select('1.e4 Nc6 2.Nf3 e5 3.Bb5 Nf6')
    check(games()[0].innerText.includes('Deviation 2 in this game, after 3…Nf6') && games()[0].innerText.includes('4.O-O') &&
      games()[0].innerText.includes('5.Re1'), 'Second deviation in the game missing: ' + games()[0].innerText)

    // A missed forced mate is a mistake, not a pawn loss.
    await select('1.e4 e5 2.Nf3 f6')
    check(safe(link('https://www.chess.com/game/live/1234567')), 'Missing Chess.com live link')
    await waitFor(() => games()[0].innerText.includes('Mistake on move 3'), 'Missed mate not flagged: ' + info().innerText)
    const chip = info().querySelector('.dev-game .first-mistake .dev-chip')!
    check(chip.textContent === 'Mistake · Missed mate' && !/\d/.test(chip.textContent), 'Mate shown as a pawn loss: ' + chip.textContent)
    check(/Stockfish\s+Bc4\s+#5 for you/.test(info().innerText), 'Missing the mating move: ' + info().innerText)
    await snap('pgn-mate')

    // Adding from a PGN: the same games are compared again with the changed repertoire,
    // without the PGN. The player, the place in the list and the filter stay.
    const player = () => results().querySelector<HTMLSelectElement>('select')?.value
    const playerBefore = player()
    const at = rows().findIndex((r) => r.ariaPressed === 'true')
    const choice = radios().find((l) => l.textContent === 'Bc4 Stockfish')!
    choice.querySelector('input')!.click()
    button('Add to repertoire…', form()).click()
    await waitFor(() => dialog(), 'Missing PGN confirmation')
    check(dialog()!.innerText.includes('Full line: 1.e4 e5 2.Nf3 f6 3.Bc4'), 'Wrong PGN confirmation')
    button('Add move', dialog()!).click()
    const notice = () => document.querySelector('.game-results .review-notice')?.textContent ?? ''
    await waitFor(() => notice().startsWith('Added 2…f6 3.Bc4 to Mine. The games here were compared again with the updated repertoire.'),
      'Missing PGN notice: ' + notice())
    check((await readText(kv, 'practice', slot))!.includes('[ChapterName "Added in Review · 2…f6 3.Bc4"]'), 'PGN addition not saved')
    await waitFor(() => !rows().some((r) => label(r) === '1.e4 e5 2.Nf3 f6'), 'The answered deviation is still listed')
    check(text().includes('3 games where your opponent left your repertoire first · 4 deviations at 3 positions ') && !setup(),
      'Results not compared again: ' + text())
    check(rows().map(label).join(' | ') === '1.e4 e5 2.Nf3 d5 | 1.e4 Nc6 2.Nf3 e5 3.Bb5 Nf6 | 1.e4 Nc6', 'Wrong positions after the change')
    check(rows()[Math.min(at, rows().length - 1)].ariaPressed === 'true', 'The selection jumped away from its place')
    check(player() === playerBefore, 'The chosen player changed')
    check(JSON.stringify(await readProgress(kv, slot)) === JSON.stringify(progress), 'Progress changed')
    metrics.push({ phase: 'pgn-recheck', positions: rows().length, selected: rows().findIndex((r) => r.ariaPressed === 'true'), player: player() })
    window.scrollTo(0, 0)
    await snap('pgn-rechecked')

    // ---- a Chess.com custom search ---------------------------------------------------
    button('Check another PGN').click()
    await waitFor(() => setup(), 'Did not return to the search')
    button('Chess.com', setup()).click()
    await waitFor(() => setup().querySelector<HTMLInputElement>('#game-username')?.value === 'Fixture', 'Username not filled')
    check(formModes()[2].ariaPressed === 'true', 'Mode not kept')
    button('Find dates', setup()).click()
    await waitFor(() => Array.from(setup().querySelectorAll('button')).some((b) => b.textContent === 'Load games'), 'Dates not found')
    button('Load games', setup()).click()
    await waitFor(() => text().includes('2 games where your opponent left your repertoire first · 2 deviations at 2 positions '),
      'Wrong Chess.com count: ' + text())
    check(results().innerText.includes('Chess.com · Fixture') && results().innerText.includes('2 processed · 2 checked'), 'Wrong search summary')
    await checkLayout('chesscom', phone)
    check(rows().map(label).join(' | ') === '1.e4 e5 2.Nf3 Nf6 | 1.e4 c5 2.Nf3 e6', 'Wrong Chess.com positions: ' + rows().map(label).join(' | '))
    check(safe(link('https://www.chess.com/game/live/2223334445')) && games()[0].innerText.includes('Chess.com'), 'Missing Chess.com live game link')
    await snap('chesscom')
    await select('1.e4 c5 2.Nf3 e6')
    check(safe(link('https://www.chess.com/game/daily/88')), 'Missing Chess.com daily game link')
    check(chessCom.join(' ') === [CC + 'archives', CC + '2025/06', CC + 'archives', CC + '2025/06'].join(' '), 'Unexpected Chess.com requests: ' + chessCom.join(' '))
    check(Number(downloads) === 1, 'Unexpected Lichess download')

    // Adding from a search compares the downloaded games again from their kept moves:
    // nothing is downloaded again, and the search form keeps what was typed.
    const requests = chessCom.length
    radios()[0].querySelector('input')!.click()
    button('Add to repertoire…', form()).click()
    await waitFor(() => dialog(), 'Missing search confirmation')
    button('Add move', dialog()!).click()
    await waitFor(() => notice().includes('The games here were compared again with the updated repertoire.'), 'Search results not compared again: ' + notice())
    await waitFor(() => rows().map(label).join(' | ') === '1.e4 e5 2.Nf3 Nf6', 'The answered search deviation is still listed')
    check(text().includes('1 game where your opponent left your repertoire first · 1 deviation at 1 position '), 'Wrong count after the change: ' + text())
    check(rows()[0].ariaPressed === 'true', 'No position selected after the change')
    check(chessCom.length === requests && Number(downloads) === 1, 'Games were downloaded again')
    window.scrollTo(0, 0)
    await snap('chesscom-rechecked')
    button('Change search').click()
    await waitFor(() => setup()?.querySelector<HTMLInputElement>('#game-username')?.value === 'Fixture', 'The search lost its username')
    checkWidth()
  } finally {
    window.fetch = fetchBefore
  }
}

const result = document.querySelector('#result')!
run().then(
  () => {
    document.title = result.textContent = 'PASS — opponent deviation tests'
  },
  (error: Error) => {
    document.title = result.textContent = `FAIL — ${error.message}`
    console.error(error)
  },
)
