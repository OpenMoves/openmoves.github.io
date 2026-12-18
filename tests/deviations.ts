// Open /tests/deviations.html on the Vite dev server. Synthetic data only: storage is
// temporary (IndexedDB is refused, localStorage is absent), Lichess and Chess.com are a
// stubbed fetch and Stockfish is a scripted worker. Nothing here reads or writes real
// browser data. Covers saved games, a pasted PGN and a Chess.com custom search.

import { Chess } from 'chess.js'
import { check, sleep, waitFor as poll } from './pageKit'

const waitFor = (test: () => unknown, message: string, ms = 5000) => poll(test, message, ms, 16)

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

/** Laid out like My deviations: the whole board is visible when the view opens, with its
 * position controls right below it and the position's details under those; the ranked positions
 * beside the board (under the details on a phone), then the summary and the games, as wide as the
 * board's column. Controls must not be covered. */
async function checkLayout(phase: string, phone: boolean) {
  const view = document.querySelector<HTMLElement>('.deviation-board')
  check(view, `${phase}: no board`)
  const box = (selector: string, scope: ParentNode = view) => scope.querySelector(selector)!.getBoundingClientRect()
  const board = box('.position-diagram .eval-frame')
  const nav = box('.position-nav')
  const info = box('.deviation-info')
  const ranking = box('.position-ranking')
  const summary = box('.deviation-summary', document)
  const games = box('.deviation-games', document)
  const stacked = ranking.top >= info.bottom - 1
  metrics.push({
    phase, phone, stacked, innerHeight, innerWidth, scrollY: Math.round(scrollY),
    navTop: Math.round(nav.top), boardTop: Math.round(board.top), boardBottom: Math.round(board.bottom),
    boardLeft: Math.round(board.left), boardRight: Math.round(board.right), boardWidth: Math.round(board.width),
    infoTop: Math.round(info.top), rankingTop: Math.round(ranking.top), rankingLeft: Math.round(ranking.left),
    summaryTop: Math.round(summary.top), summaryLeft: Math.round(summary.left), summaryWidth: Math.round(summary.width),
    gamesTop: Math.round(games.top), navLeft: Math.round(nav.left), navWidth: Math.round(nav.width),
    overflowX: document.documentElement.scrollWidth - innerWidth,
  })
  check(document.documentElement.scrollWidth <= innerWidth + 1, `${phase}: the page scrolls sideways`)
  check(board.top >= 0 && board.bottom <= innerHeight + 1, `${phase}: board not fully visible on entry (${Math.round(board.top)}–${Math.round(board.bottom)} of ${innerHeight})`)
  // Lichess-style: the board first, its position controls right below it.
  check(nav.top >= board.bottom - 1 && (phone ? nav.bottom - board.top <= innerHeight : nav.bottom <= innerHeight + 1),
    `${phase}: position controls not right below the board`)
  check(info.top >= nav.bottom - 1, `${phase}: the position's details are not under its controls`)
  if (phone) check(stacked, `${phase}: one-column order is not board, controls, details, positions`)
  else check(ranking.left >= board.right - 1, `${phase}: the positions are not beside the board`)
  check(summary.top >= Math.max(info.bottom, ranking.bottom) - 1 && games.top >= summary.bottom - 1,
    `${phase}: the summary and the games do not follow the board`)
  if (!phone) {
    for (const [name, card] of [['summary', summary], ['games', games]] as const) {
      check(Math.abs(card.left - nav.left) <= 1 && Math.abs(card.right - nav.right) <= 1,
        `${phase}: the ${name} is not as wide as the board's column (${Math.round(card.left)}–${Math.round(card.right)} vs ${Math.round(nav.left)}–${Math.round(nav.right)})`)
    }
  }
  // Every control is the topmost element at its centre once scrolled to.
  const controls = [
    ...view.querySelectorAll<HTMLElement>('.position-nav .btn, .arrow-switch, .deviation-engine button, .deviation-engine select'),
    view.querySelector<HTMLElement>('.add-response > summary')!,
    view.querySelector<HTMLElement>('.departure-groups .game-row')!,
    document.querySelector<HTMLElement>('.deviation-games .game-row')!,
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

const flat = (el: Element | null | undefined) => (el as HTMLElement | null | undefined)?.innerText.replace(/\s+/g, ' ').trim() ?? ''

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
  // 3.Bc4 is a mistake right after the deviation: a response can be added there. 3.Nc3, which no
  // game played, is only checked when you play it on the board.
  [after(['e4', 'e5', 'Nf3', 'd6'])]: { moves: { d2d4: 45, f1c4: -60, b1c3: 5 }, best: ['d2d4', 45] },
  [after(['e4', 'e5', 'Nf3', 'd6', 'd4', 'exd4'])]: { moves: { d1d4: 20 }, best: ['f3d4', 40] },
  [after(['e4', 'e5', 'Nf3', 'd6', 'd4', 'exd4', 'Qxd4', 'Nc6'])]: { moves: { d4d1: -80 }, best: ['d4e3', 30] },
  [after(['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Nf6'])]: { moves: { f3g5: -120 }, best: ['d2d3', 20] },
  [after(['e4', 'e5', 'Nf3', 'd6', 'd4', 'Bg4'])]: { moves: { d4e5: 60 }, best: ['d4e5', 60] },
  [after(['e4', 'c5', 'Nf3', 'Nc6'])]: { moves: { d2d4: 30 }, best: ['d2d4', 30] },
  [after(['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4'])]: { moves: { f3d4: 25 }, best: ['f3d4', 25] },
  // Missing a (scripted) forced mate is a mistake without a pawn value.
  [after(['e4', 'e5', 'Nf3', 'f6'])]: { moves: { f3e5: 150 }, best: ['f1c4', 'mate 5'] },
  // A mistake in the PGN game without a site id, and one in each Chess.com game.
  [after(['e4', 'e5', 'Nf3', 'd5', 'exd5', 'Qxd5'])]: { moves: { b1c3: -60 }, best: ['d2d4', 60] },
  [after(['e4', 'e5', 'Nf3', 'Nf6'])]: { moves: { f3e5: -50 }, best: ['b1c3', 60] },
  [after(['e4', 'c5', 'Nf3', 'e6'])]: { moves: { d2d4: -40 }, best: ['b1c3', 70] },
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
    // The app's own files, such as the board's sounds.
    if (new URL(url).origin === location.origin) return fetchBefore(input, init)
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
    check(modes().map((b) => b.textContent).join('|') === 'My deviations|Opponent deviations',
      'Missing the opponent deviation mode')
    button('Opponent deviations', filters()).click()
    await waitFor(() => modes()[1].ariaPressed === 'true', 'Mode did not switch')
    check(document.querySelector('.game-mode'), 'Learn and Quiz missing for opponent deviations')
    const windowSelect = () => document.querySelector<HTMLSelectElement>('.reply-settings select')!
    check(windowSelect().value === '2' && windowSelect().selectedOptions[0].textContent === '2 (default)', 'Wrong default window')
    check(flat(document.querySelector('.reply-settings')) === 'Mistake check Your moves after the deviation 1 2 (default) 3 4 5 6 7 8 9 10',
      'The window setting carries extra text: ' + flat(document.querySelector('.reply-settings')))
    check(downloads === 0, 'Downloaded before the user asked')
    // Held, Stockfish's first search waits until it is released.
    engine.hold = true
    button('Load all games', provider()).click()

    const summary = () => document.querySelector<HTMLElement>('.deviation-summary')!
    const text = () => flat(summary())
    await waitFor(() => text().includes('Opponent left prep first in 4 of 7 games'), 'Wrong deviation count: ' + text())
    check(Number(downloads) === 1, 'Expected one download')
    // Every position in the window is scored, without asking, at depth 12.
    const status = () => document.querySelector<HTMLElement>('.deviation-engine')!
    await waitFor(() => flat(status()).startsWith('Scoring… 0 / 6'), 'Scoring did not start: ' + flat(status()))
    check(/^No mistakes found so far\./.test(flat(document.querySelector('.review-placeholder [role=status]'))),
      'Missing the starting board while nothing is found')
    await waitFor(() => engine.searches.length > 0, 'Stockfish was not asked for anything')
    check(engine.searches[0] === 'go depth 12 @ ' + after(['e4', 'e5', 'Nf3', 'd6']),
      'Scoring must start with Stockfish’s own choice in the most visited position: ' + engine.searches[0])
    button('Stop', status()).click()
    await waitFor(() => flat(status()).startsWith('Stopped 0 / 6') && button('Resume', status()), 'Stop did not stop: ' + flat(status()))
    FakeStockfish.release()
    await sleep(100)
    check(flat(status()).startsWith('Stopped 0 / 6'), 'A stopped search produced a score')
    engine.hold = false
    button('Resume', status()).click()
    await waitFor(() => flat(status()).startsWith('All scored 6 / 6'), 'Scoring did not finish: ' + flat(status()))
    // A move that is Stockfish's own choice needs no second search.
    const searchesAt = (sans: string[]) => engine.searches.filter((s) => s.endsWith(' @ ' + after(sans))).map((s) => s.split(' @ ')[0])
    check(searchesAt(['e4', 'e5', 'Nf3', 'd6', 'd4', 'Bg4']).join() === 'go depth 12', 'Searched a best move twice')
    check(searchesAt(['e4', 'e5', 'Nf3', 'd6']).at(-1) === 'go depth 12 searchmoves f1c4', 'Searched more than the moves that differ')
    check(!engine.searches.some((s) => / depth 18/.test(s)), 'Scored at Evaluation’s depth')

    const rows = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.deviation-board .departure-groups .game-row'))
    const label = (r: HTMLElement) => r.querySelector('.position-label')!.textContent
    await waitFor(() => rows().length === 2, 'Expected two positions with a mistake')
    check(rows().map(label).join(' | ') === '1.e4 e5 2.Nf3 d6 | 1.e4 e5 2.Nf3 d6 3.Bc4 Nf6', 'Wrong ranked positions: ' + rows().map(label).join(' | '))
    // Phones drop "Last mistake ·" to fit the strip of rows, as My deviations does.
    check(flat(rows()[0]).endsWith((phone ? '' : 'Last mistake · ') + '2025-06-01 1 of 3') && flat(rows()[1]).endsWith('1 of 1'),
      'Wrong mistake counts: ' + rows().map(flat).join(' | '))
    check(text().includes('2 mistakes in 1 game'), 'Wrong mistake total: ' + text())
    check(flat(document.querySelector('.position-ranking h2')) === 'Mistakes' && flat(document.querySelector('.mistake-rule')).startsWith('Your next 2 moves after each opponent deviation, in up to 10 encounters per position.'),
      'Missing the list heading or rule')
    await checkLayout('saved', phone)
    const info = () => document.querySelector<HTMLElement>('.deviation-info')!
    check(flat(info()).includes('You played 3.d4 ×2 Best 3.Bc4 ×1 Mistake −1.05') && flat(info()).includes('Stockfish 3.d4') &&
      flat(info()).includes('Deviation 2…d6 ×3 instead of 2…Nc6'), 'Wrong position details: ' + flat(info()))
    check(document.querySelector('.deviation-board .analysis-board[aria-label^="Position 1, White to move · 1.e4 e5 2.Nf3 d6"]'), 'Board label missing')
    const arrows = () => Array.from(document.querySelectorAll('.deviation-board .analysis-arrows .arrow'), (a) => a.getAttribute('class')!.split(' ')[1]).sort()
    check(arrows().join() === 'arrow-engine,arrow-mistake', 'Expected your mistake and Stockfish’s move: ' + arrows().join())
    button('↗ Arrows', info()).click()
    await waitFor(() => !arrows().length, 'Arrows did not hide')
    button('↗ Arrows', info()).click()
    await waitFor(() => arrows().length === 2, 'Arrows did not come back')

    // Your turn, as in My deviations. A move from your games is judged at once: a mistake
    // is shown, then taken back.
    const feedback = () => flat(info().querySelector('.analysis-feedback'))
    const pieceOn = (sq: string) => Array.from(document.querySelectorAll<HTMLElement & { cgKey: string }>('.deviation-board cg-board piece'))
      .find((p) => p.cgKey === sq && !p.classList.contains('fading'))
    const play = async (san: string) => {
      const keyboard = info().querySelector<HTMLDetailsElement>('.move-keyboard')!
      keyboard.open = true
      await waitFor(() => info().querySelector('.analysis-move input'), 'Missing the move input')
      type(info().querySelector<HTMLInputElement>('.analysis-move input')!, san)
      info().querySelector<HTMLFormElement>('.analysis-move')!.requestSubmit()
    }
    check(feedback() === 'White to move' && pieceOn('f1') && !pieceOn('c4'), 'Wrong starting turn: ' + feedback())
    const searched = engine.searches.length
    await play('Bc4')
    await waitFor(() => feedback() === '3.Bc4 Mistake −1.05' && pieceOn('c4'), 'The mistake was not shown: ' + feedback())
    check(!arrows().length, 'Arrows shown over your move')
    await waitFor(() => feedback() === 'Try again 3.Bc4 Mistake −1.05' && pieceOn('f1') && !pieceOn('c4'),
      'The mistake was not taken back: ' + feedback())
    await waitFor(() => arrows().length === 2, 'Arrows did not come back after the mistake')
    // A move no game played: Stockfish checks it alone, at the scoring depth.
    await play('Nc3')
    await waitFor(() => feedback() === 'Good move · 3.Nc3 OK −0.40', 'Nc3 was not judged: ' + feedback())
    check(engine.searches.slice(searched).join() === 'go depth 12 searchmoves b1c3 @ ' + after(['e4', 'e5', 'Nf3', 'd6']),
      'Nc3 was not checked alone: ' + engine.searches.slice(searched).join(' / '))
    check(pieceOn('c3') && !arrows().length && !info().querySelector('.move-keyboard'), 'A good move did not stay on the board')
    await snap('played')
    button('Play again', info()).click()
    await waitFor(() => feedback() === 'White to move' && pieceOn('b1') && arrows().length === 2, 'Play again did not reset the board')
    await play('d4')
    await waitFor(() => feedback() === 'Best move · 3.d4', 'Stockfish’s move was not best: ' + feedback())
    check(engine.searches.length === searched + 1, 'Searched a known move')
    button('Play again', info()).click()
    await waitFor(() => feedback() === 'White to move', 'Play again did not reset the turn')

    // The latest games at this position, newest first, as in My deviations.
    const games = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.deviation-games .game-row'))
    check(flat(document.querySelector('.deviation-games h2')) === 'Recent encounters (3)', 'Wrong games heading')
    check(games().map(flat).join(' | ') ===
      'Lichess · Game 1 · Fixture – Opponent7 · 2025-06-01 12:06:00 3.d4 Best → | Lichess · Game 6 · Fixture – Opponent2 · 2025-06-01 12:01:00 3.Bc4 Mistake −1.05 → | Lichess · Game 7 · Fixture – Opponent1 · 2025-06-01 12:00:00 3.d4 Best →',
      'Wrong games: ' + games().map(flat).join(' | '))
    button('1 mistake in 3 encounters ↓', info()).click()
    await waitFor(() => document.activeElement === document.querySelector('.deviation-games h2'), 'The games link did not move to the games')
    // A game opened from the list: its move alone, the moves since the deviation and its page.
    games()[1].click()
    await waitFor(() => games()[1].ariaPressed === 'true' && info().querySelector('.selected-game'), 'Game did not open')
    check(flat(info().querySelector('.dev-context')) === '2…d6 3.Bc4 Mistake −1.05', 'Wrong moves since the deviation: ' + flat(info().querySelector('.dev-context')))
    const gameLink = info().querySelector<HTMLAnchorElement>('.selected-game a')!
    check(gameLink?.href === 'https://lichess.org/devgame2' && gameLink.target === '_blank' && gameLink.rel.includes('noopener') &&
      gameLink.textContent === 'Open on Lichess ↗', 'Missing safe source link')
    games()[0].click()
    await waitFor(() => games()[0].ariaPressed === 'true' && arrows().join() === 'arrow-engine', 'A game with Stockfish’s move should show it alone')
    button('← All games', info()).click()
    await waitFor(() => !info().querySelector('.selected-game') && arrows().length === 2, 'Could not return to all games')
    checkWidth()
    await snap('scored')

    // The window counts your own moves: the second is two plies after the first.
    if (phone) button('Filters').click()
    choose(windowSelect(), '3')
    await waitFor(() => rows().length === 3 && flat(status()).startsWith('All scored 7 / 7'), 'Window 3: ' + rows().map(label).join(' | '))
    check(label(rows()[2])!.endsWith('4.Qxd4 Nc6') && text().includes('3 mistakes in 2 games'), 'Window 3: ' + text())
    choose(windowSelect(), '1')
    await waitFor(() => rows().length === 1 && text().includes('1 mistake in 1 game'), 'Window 1: ' + text())
    choose(windowSelect(), '2')
    await waitFor(() => rows().length === 2 && text().includes('2 mistakes in 1 game'), 'Window 2: ' + text())
    // Encounters per position count here too. With one, the first position's latest game, a
    // good move, clears it.
    const limit = () => document.querySelector<HTMLInputElement>('.encounter-limit input')!
    limit().closest('details')!.open = true
    check(limit().value === '10' && flat(limit().closest('.encounter-limit')) === 'Encounters per position (default 10) Use default',
      'Wrong encounter setting: ' + flat(limit().closest('.encounter-limit')))
    type(limit(), '1')
    await sleep(0)
    limit().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await waitFor(() => rows().length === 1 && label(rows()[0]) === '1.e4 e5 2.Nf3 d6 3.Bc4 Nf6' && text().includes('1 mistake in 1 game'),
      'Limit 1: ' + rows().map(label).join(' | '))
    button('Use default', filters()).click()
    await waitFor(() => rows().length === 2 && limit().value === '10', 'Use default did not count ten encounters again')
    if (phone) button('View board').click()

    // The quiz: the same positions, without the list, the games or arrows. Stockfish judges your
    // move: right unless it is a mistake.
    const quizMode = (value: string) => document.querySelector<HTMLInputElement>(`.game-mode input[value="${value}"]`)!
    // It starts at the position on the board, as in My deviations.
    rows()[0].click()
    await waitFor(() => rows()[0].ariaPressed === 'true', 'Could not choose the first position')
    quizMode('Quiz').click()
    const quiz = () => document.querySelector<HTMLElement>('.deviation-board.game-quiz')
    await waitFor(() => quiz(), 'The quiz did not open')
    const question = () => flat(quiz()?.querySelector('[role=status]'))
    check(question() === 'White to move' && flat(quiz()!.querySelector('.position-nav strong')) === 'Position 1 of 2',
      'Wrong first question: ' + question())
    check(!document.querySelector('.position-ranking, .deviation-games, .analysis-arrows'), 'The quiz shows more than the position')
    const answer = async (san: string) => {
      quiz()!.querySelector<HTMLButtonElement>('.move-keyboard-reveal')?.click()
      await waitFor(() => quiz()!.querySelector('.analysis-move input'), 'Missing the quiz move input')
      type(quiz()!.querySelector<HTMLInputElement>('.analysis-move input')!, san)
      quiz()!.querySelector<HTMLFormElement>('.analysis-move')!.requestSubmit()
    }
    await answer('Bc4')
    await waitFor(() => question() === 'Incorrect · Bc4 Mistake −1.05 · Stockfish · d4', 'A mistake was not wrong: ' + question())
    button('Try again', quiz()!).click()
    await waitFor(() => question() === 'White to move', 'Try again did not reset the question')
    await answer('Nc3')
    await waitFor(() => question() === 'Correct · Nc3 OK −0.40 Next position in 3 seconds.', 'A good move was not right: ' + question())
    await waitFor(() => flat(quiz()?.querySelector('.position-nav strong')) === 'Position 2 of 2', 'The quiz did not move on')
    await snap('quiz')
    quizMode('Learn').click()
    await waitFor(() => !quiz() && rows().length === 2, 'Learn did not come back')

    // Keyboard.
    rows()[0].focus()
    rows()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    await waitFor(() => rows()[1].ariaPressed === 'true' && document.activeElement === rows()[1], 'Arrow keys did not move')
    check(document.querySelector('.position-nav strong')?.textContent === 'Position 2 of 2', 'Wrong position counter')
    check(flat(info()).includes('You played 4.Ng5 ×1 Mistake −1.40') && !info().querySelector('.add-response'),
      'A later position offers to add a response: ' + flat(info()))
    rows()[0].click()
    await waitFor(() => rows()[0].ariaPressed === 'true', 'Could not reselect')

    // Adding a response right after the deviation: nothing changes until confirmed.
    const add = () => info().querySelector<HTMLDetailsElement>('.add-response')!
    add().querySelector('summary')!.click()
    await waitFor(() => add().open, 'Add a response did not open')
    const form = () => add().querySelector<HTMLFormElement>('form')!
    const radios = () => Array.from(form().querySelectorAll<HTMLLabelElement>('.dev-choices label'))
    check(radios().map((l) => l.textContent).join('|') === 'd4 Your move|Bc4 Your move · mistake|Another move',
      'Wrong response choices: ' + radios().map((l) => l.textContent).join('|'))
    check(radios()[0].querySelector('input')!.checked, 'The first choice should be a move that wasn’t a mistake')
    check(form().innerText.includes('Repertoire: Mine'), 'Missing target repertoire')
    radios()[2].querySelector('input')!.click()
    await waitFor(() => form().querySelector('.dev-move-input'), 'Missing move field')
    type(form().querySelector<HTMLInputElement>('.dev-move-input')!, 'Qh8')
    button('Add to repertoire…', form()).click()
    await waitFor(() => add().querySelector('[role=alert]')?.textContent === 'Enter a legal move for this position.',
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
    await waitFor(() => !dialog() && add().querySelector('[role=status]')?.textContent === 'Nothing was changed.',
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
    await waitFor(() => text().includes('Opponent left prep first in 1 of 7 games'), 'Review did not refresh: ' + text())
    await waitFor(() => !rows().length && /^No mistakes in 2 positions\./.test(flat(document.querySelector('.review-placeholder [role=status]'))),
      'The answered positions are still listed')
    check(Number(downloads) === 1, 'Adding a move downloaded games')
    checkWidth()
    await snap('added')

    // The same response again is reported, not duplicated.
    const { planAddition } = await import('../src/practice/addResponse')
    const again = await planAddition(kv, slot, { before: after(['e4', 'e5', 'Nf3']), deviation: 'd6', response: 'd4' })
    check(again.kind === 'duplicate', 'Duplicate not detected')

    // With Stockfish off, the page offers to turn it on.
    const { analysis } = await import('../src/engine/analysis')
    analysis.setEnabled(false)
    await waitFor(() => Array.from(status()?.querySelectorAll('button') ?? []).some((b) => b.textContent?.trim() === 'Turn on Stockfish'),
      'Missing the way to turn Stockfish on')
    button('Turn on Stockfish', status()).click()
    await waitFor(() => flat(status()).startsWith('All scored 2 / 2'), 'Stockfish did not turn on: ' + flat(status()))

    // Leaving the mode releases the engine.
    if (filters().hidden) button('Filters').click()
    await waitFor(() => !filters().hidden, 'Filters did not open')
    button('My deviations', filters()).click()
    await waitFor(() => !document.querySelector('.deviation-summary'), 'Deviation view stayed mounted')
    const before = engine.searches.length
    await sleep(100)
    check(engine.searches.length === before, 'Engine kept working after leaving the view')

    // ---- a pasted PGN ----------------------------------------------------------------
    engine.lenient = true
    location.hash = '#/games/white/' + slot.id + '/search'
    const setup = () => document.querySelector<HTMLFormElement>('form.game-input')!
    await waitFor(() => setup()?.querySelector('.import-choices'), 'Missing custom search setup')
    button('PGN', setup()).click()
    const formModes = () => Array.from(setup().querySelectorAll<HTMLButtonElement>('.comparison-mode button'))
    await waitFor(() => setup().querySelector('textarea') && formModes().length === 2, 'Missing the opponent mode for a PGN')
    button('Opponent deviations', setup()).click()
    await waitFor(() => formModes()[1].ariaPressed === 'true', 'PGN mode did not switch')
    check(setup().querySelector('.game-mode'), 'Learn and Quiz missing for a PGN in opponent mode')
    check(setup().querySelector<HTMLSelectElement>('.reply-settings select')!.value === '2', 'Window not shared')
    type(setup().querySelector('textarea')!, PGN)
    button('Check PGN', setup()).click()
    const results = () => document.querySelector<HTMLElement>('.game-results')!
    await waitFor(() => results()?.querySelector('.game-player select'), 'Missing player choice')
    // Fixture plays in every game, so the PGN's owner is chosen already.
    check(results().querySelector<HTMLSelectElement>('.game-player select')!.value === 'Fixture', 'Owner not preselected')
    await waitFor(() => text().includes('Opponent left prep first in 4 of 4 games'), 'Wrong PGN count: ' + text())
    check(results().querySelector('.game-mode') && !results().querySelector('.checked-games:not(.deviation-games)'),
      'Learn and Quiz missing, or My deviations views shown in opponent mode')
    await waitFor(() => flat(status()).startsWith('All scored 9 / 9'), 'PGN positions not all scored: ' + flat(status()))
    // The window runs on through a return to your repertoire (3.Bb5), and a second deviation in
    // the same game (3…Nf6) has its own moves.
    check(searchesAt(['e4', 'Nc6', 'Nf3', 'e5']).length > 0 && searchesAt(['e4', 'Nc6', 'Nf3', 'e5', 'Bb5', 'Nf6']).length > 0,
      'A return to your repertoire or a second deviation was not scored')
    // The latest mistake first.
    await waitFor(() => rows().length === 2, 'Expected two PGN positions with a mistake')
    check(rows().map(label).join(' | ') === '1.e4 e5 2.Nf3 d5 3.exd5 Qxd5 | 1.e4 e5 2.Nf3 f6', 'Wrong PGN positions: ' + rows().map(label).join(' | '))
    await checkLayout('pgn', phone)
    const select = async (name: string) => {
      rows().find((r) => label(r) === name)!.click()
      await waitFor(() => rows().find((r) => label(r) === name)?.ariaPressed === 'true', 'Could not select ' + name)
    }
    const safe = (a: HTMLAnchorElement | null | undefined) => !!a && a.target === '_blank' && a.rel.includes('noopener') && a.rel.includes('noreferrer')
    games()[0].click()
    await waitFor(() => info().querySelector('.selected-game'), 'PGN game did not open')
    check(!info().querySelector('.selected-game a'), 'A game without an id must not link')
    await snap('pgn')

    // A missed forced mate is a mistake, not a pawn loss.
    await select('1.e4 e5 2.Nf3 f6')
    const chip = info().querySelector('.dev-reply .dev-chip')!
    check(chip.textContent === 'Mistake · Missed mate' && !/\d/.test(chip.textContent), 'Mate shown as a pawn loss: ' + chip.textContent)
    check(flat(info()).includes('Stockfish 3.Bc4'), 'Missing the mating move: ' + flat(info()))
    games()[0].click()
    await waitFor(() => info().querySelector('.selected-game'), 'PGN game did not open')
    check(safe(info().querySelector<HTMLAnchorElement>('a[href="https://www.chess.com/game/live/1234567"]')), 'Missing Chess.com live link')
    await snap('pgn-mate')

    // Adding from a PGN: the same games are compared again with the changed repertoire,
    // without the PGN. The player and the place in the list stay.
    const player = () => results().querySelector<HTMLSelectElement>('select')?.value
    const playerBefore = player()
    const at = rows().findIndex((r) => r.ariaPressed === 'true')
    add().querySelector('summary')!.click()
    await waitFor(() => add().open, 'Add a response did not open')
    check(radios().map((l) => l.textContent).join('|') === 'Nxe5 Your move · mistake|Bc4 Stockfish|Another move',
      'Wrong PGN choices: ' + radios().map((l) => l.textContent).join('|'))
    radios().find((l) => l.textContent === 'Bc4 Stockfish')!.querySelector('input')!.click()
    button('Add to repertoire…', form()).click()
    await waitFor(() => dialog(), 'Missing PGN confirmation')
    check(dialog()!.innerText.includes('Full line: 1.e4 e5 2.Nf3 f6 3.Bc4'), 'Wrong PGN confirmation')
    button('Add move', dialog()!).click()
    const notice = () => document.querySelector('.game-results .review-notice')?.textContent ?? ''
    await waitFor(() => notice().startsWith('Added 2…f6 3.Bc4 to Mine. The games here were compared again with the updated repertoire.'),
      'Missing PGN notice: ' + notice())
    check((await readText(kv, 'practice', slot))!.includes('[ChapterName "Added in Review · 2…f6 3.Bc4"]'), 'PGN addition not saved')
    await waitFor(() => !rows().some((r) => label(r) === '1.e4 e5 2.Nf3 f6'), 'The answered deviation is still listed')
    check(text().includes('Opponent left prep first in 3 of 4 games') && !setup(), 'Results not compared again: ' + text())
    check(rows().map(label).join(' | ') === '1.e4 e5 2.Nf3 d5 3.exd5 Qxd5', 'Wrong positions after the change')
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
    check(formModes()[1].ariaPressed === 'true', 'Mode not kept')
    button('Find dates', setup()).click()
    await waitFor(() => Array.from(setup().querySelectorAll('button')).some((b) => b.textContent === 'Load games'), 'Dates not found')
    button('Load games', setup()).click()
    await waitFor(() => text().includes('Opponent left prep first in 2 of 2 games'), 'Wrong Chess.com count: ' + text())
    check(results().innerText.includes('Chess.com · Fixture') && results().innerText.includes('2 processed · 2 checked'), 'Wrong search summary')
    await waitFor(() => rows().length === 2, 'Expected two Chess.com positions with a mistake')
    await checkLayout('chesscom', phone)
    check(rows().map(label).join(' | ') === '1.e4 e5 2.Nf3 Nf6 | 1.e4 c5 2.Nf3 e6', 'Wrong Chess.com positions: ' + rows().map(label).join(' | '))
    games()[0].click()
    await waitFor(() => info().querySelector('.selected-game'), 'Chess.com game did not open')
    check(safe(info().querySelector<HTMLAnchorElement>('a[href="https://www.chess.com/game/live/2223334445"]')) && games()[0].innerText.includes('Chess.com'),
      'Missing Chess.com live game link')
    await snap('chesscom')
    await select('1.e4 c5 2.Nf3 e6')
    games()[0].click()
    await waitFor(() => info().querySelector('.selected-game'), 'Chess.com daily game did not open')
    check(safe(info().querySelector<HTMLAnchorElement>('a[href="https://www.chess.com/game/daily/88"]')), 'Missing Chess.com daily game link')
    check(chessCom.join(' ') === [CC + 'archives', CC + '2025/06', CC + 'archives', CC + '2025/06'].join(' '), 'Unexpected Chess.com requests: ' + chessCom.join(' '))
    check(Number(downloads) === 1, 'Unexpected Lichess download')

    // Adding from a search compares the downloaded games again from their kept moves:
    // nothing is downloaded again, and the search form keeps what was typed.
    const requests = chessCom.length
    add().querySelector('summary')!.click()
    await waitFor(() => add().open, 'Add a response did not open')
    radios()[0].querySelector('input')!.click()
    button('Add to repertoire…', form()).click()
    await waitFor(() => dialog(), 'Missing search confirmation')
    button('Add move', dialog()!).click()
    await waitFor(() => notice().includes('The games here were compared again with the updated repertoire.'), 'Search results not compared again: ' + notice())
    await waitFor(() => rows().map(label).join(' | ') === '1.e4 e5 2.Nf3 Nf6', 'The answered search deviation is still listed')
    check(text().includes('Opponent left prep first in 1 of 2 games'), 'Wrong count after the change: ' + text())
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
