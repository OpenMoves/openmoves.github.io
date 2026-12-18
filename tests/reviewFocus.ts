// Open /tests/reviewFocus.html on the Vite dev server. Synthetic data only, like
// deviations.html: storage is temporary (IndexedDB is refused, localStorage is absent),
// Lichess is a stubbed fetch and Stockfish is a scripted worker that also answers MultiPV
// searches with whole lines. Nothing here reads or writes real browser data.
//
// 1. Last few encounters: the Stockfish area at the top of the panel right of the board: the
//    position's details on a wide Review page, the Deviations list below 1000px (under the
//    board on a phone). Off by default with only its switch; on, the score, the bar and three lines for
//    the position on the board and never another's, also when a search is stopped mid-way;
//    the keyboard; a mate; the continuation board; the quiz shows none.
// 2. Opponent deviations: the positions where you made a mistake in your next moves after the
//    deviation, scored without asking, with the board on screen going first; a missed mate, a later
//    mistake with the moves that led to it, the same mistake in two games, the move window, and
//    a way to turn Stockfish on.
// 3. Both: back to Last few encounters with the lines, then leaving releases the engine.

import { Chess } from 'chess.js'

function check(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Error(message)
}

async function waitFor(test: () => unknown, message: string | (() => string), ms = 5000) {
  const deadline = performance.now() + ms
  while (!test()) {
    if (performance.now() >= deadline) throw new Error(typeof message === 'function' ? message() : message)
    await new Promise((resolve) => setTimeout(resolve, 16))
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

function find(label: string, scope: Element = document.querySelector('#root')!) {
  return Array.from(scope.querySelectorAll('button')).find((b) => b.textContent?.trim() === label)
}

function button(label: string, scope?: Element) {
  const found = find(label, scope)
  check(found instanceof HTMLButtonElement, `Missing button ${label}`)
  return found
}

const visible = (el: Element | null | undefined): el is HTMLElement => !!el && el.getClientRects().length > 0

function checkWidth(phase: string) {
  check(document.documentElement.scrollWidth <= innerWidth + 1, phase + ': the page scrolls sideways')
}

function choose(select: HTMLSelectElement, value: string) {
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

const W = window as unknown as { __driver?: boolean; __snap?: string | null; __key?: string | null; __metrics?: unknown }
const metrics: Record<string, unknown>[] = []
W.__metrics = metrics

/** Lets an outside driver take a screenshot. Without one, carries on at once. */
async function snap(name: string) {
  if (!W.__driver) return
  W.__snap = name
  await waitFor(() => W.__snap === null, 'Screenshot ' + name + ' timed out', 20000)
}

/** A trusted key press on the focused element, from the driver. False without one. */
async function press(key: string) {
  if (!W.__driver) return false
  W.__key = key
  await waitFor(() => W.__key === null, 'Key ' + key + ' timed out', 20000)
  await pause(60)
  return true
}

// ---- boards ------------------------------------------------------------------------------

const FILES = 'abcdefgh'
/** The square at SVG point (x, y) of a board with White at the bottom (100 units a square). */
const squareAt = (x: number, y: number) => FILES[Math.floor(x / 100)] + (8 - Math.floor(y / 100))

function placementOf(fen: string) {
  const list: string[] = []
  for (const row of new Chess(fen).board()) for (const p of row) if (p) list.push(p.square + '=' + p.color + p.type)
  return list.sort().join(' ')
}

function arrowSquares(g: Element) {
  const line = g.querySelector('line')!
  const [tipX, tipY] = g.querySelector('polygon')!.getAttribute('points')!.split(' ')[0].split(',').map(Number)
  return squareAt(Number(line.getAttribute('x1')), Number(line.getAttribute('y1'))) + squareAt(tipX, tipY)
}

type CgElement = HTMLElement & { cgKey: string }
const ROLES: Record<string, string> = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' }

/** The pieces of a playable (Chessground) board, as "e4=wp", sorted like placementOf(). */
function cgPlacement(root: Element) {
  return Array.from(root.querySelectorAll<CgElement>('cg-board piece:not(.fading):not(.ghost)'), (p) =>
    p.cgKey + '=' + (p.classList.contains('white') ? 'w' : 'b') + ROLES[Object.keys(ROLES).find((r) => p.classList.contains(r))!],
  ).sort().join(' ')
}

function cgLastMove(root: Element) {
  return Array.from(root.querySelectorAll<CgElement>('cg-board square.last-move'), (s) => s.cgKey).sort().join(' ')
}

// ---- a scripted Stockfish ---------------------------------------------------------------

const key = (fen: string) => fen.split(' ').slice(0, 4).join(' ')

function fenAfter(sans: string[]) {
  const chess = new Chess()
  for (const san of sans) chess.move(san)
  return chess.fen()
}
const after = (sans: string[]) => key(fenAfter(sans))

// Side-to-move scores (White is to move everywhere here): centipawns, or 'mate N'.
type Value = number | `mate ${number}` | `mate -${number}`

// Opponent deviations: your candidate moves and Stockfish's best move.
const SCORES: Record<string, { moves: Record<string, Value>; best: [string, Value] }> = {
  [after(['e4', 'e5', 'Nf3', 'd6'])]: { moves: { d2d4: 45, f1c4: 35 }, best: ['d2d4', 45] },
  [after(['e4', 'e5', 'Nf3', 'd6', 'd4', 'exd4'])]: { moves: { d1d4: 20 }, best: ['f3d4', 40] },
  [after(['e4', 'e5', 'Nf3', 'd6', 'd4', 'exd4', 'Qxd4', 'Nc6'])]: { moves: { d4d1: -80 }, best: ['d4e3', 30] },
  [after(['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Nf6'])]: { moves: { f3g5: -120 }, best: ['d2d3', 20] },
  [after(['e4', 'e5', 'Nf3', 'd6', 'd4', 'Bg4'])]: { moves: { d4e5: 60 }, best: ['d4e5', 60] },
  [after(['e4', 'c5', 'Nf3', 'Nc6'])]: { moves: { d2d4: 30 }, best: ['d2d4', 30] },
  [after(['e4', 'c5', 'Nf3', 'Nc6', 'd4', 'cxd4'])]: { moves: { f3d4: 25 }, best: ['f3d4', 25] },
  [after(['e4', 'e5', 'Nf3', 'f6'])]: { moves: { f3e5: 150 }, best: ['f1c4', 'mate 5'] },
}

// Last few encounters: the top three lines at your departures. Opponent deviations shows the
// starting position until a mistake is found.
const START = new Chess().fen()
const A = fenAfter(['e4', 'e5'])
const B = fenAfter(['e4', 'c5'])
const C = fenAfter(['e4', 'f6', 'd4', 'g5'])
const LINES: Record<string, [Value, string][]> = {
  [key(START)]: [[20, 'e2e4 e7e5 g1f3'], [15, 'd2d4 d7d5 c2c4'], [10, 'g1f3 d7d5 d2d4']],
  [key(A)]: [[30, 'g1f3 b8c6 f1b5'], [25, 'f1c4 g8f6 d2d3'], [20, 'b1c3 g8f6 f2f4']],
  [key(B)]: [[35, 'b1c3 b8c6 g2g3'], [20, 'g1f3 d7d6 d2d4'], [15, 'c2c3 d7d5 e4d5']],
  [key(C)]: [['mate 1', 'd1h5'], [450, 'b1c3 f8g7 h2h4'], [400, 'f1d3 b8c6 c2c3']],
}
// What each position's lines read like on screen.
const SHOWN: Record<'A' | 'B' | 'C', string[]> = {
  A: ['+0.30|2.Nf3 Nc6 3.Bb5', '+0.25|2.Bc4 Nf6 3.d3', '+0.20|2.Nc3 Nf6 3.f4'],
  B: ['+0.35|2.Nc3 Nc6 3.g3', '+0.20|2.Nf3 d6 3.d4', '+0.15|2.c3 d5 3.exd5'],
  C: ['#1|3.Qh5#', '+4.50|3.Nc3 Bg7 4.h4', '+4.00|3.Bd3 Nc6 4.c3'],
}

const rank = (v: Value) => typeof v === 'number' ? v : Number(v.slice(5)) > 0 ? 1e6 - Number(v.slice(5)) : -1e6 - Number(v.slice(5))
const uciScore = (v: Value) => typeof v === 'number' ? 'cp ' + v : v

const engine = {
  hold: false,
  lenient: false,
  /** Like a real engine, a stopped search still prints its last lines before "bestmove". */
  lateOnStop: false,
  late: 0,
  searches: [] as string[],
  workers: [] as FakeStockfish[],
}

class FakeStockfish {
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  private fen = ''
  private multipv = 1
  private pending: { fen: string; go: string; multipv: number } | null = null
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
      this.pending = { fen: this.fen, go: cmd, multipv: this.multipv }
      engine.searches.push(`${cmd} mpv${this.multipv} @ ${key(this.fen)}`)
      if (!engine.hold) this.answer()
    } else if (cmd === 'stop' && this.pending) {
      const job = this.pending
      this.pending = null
      if (engine.lateOnStop) {
        engine.late++
        this.info(job)
      }
      this.say('bestmove 0000')
    }
  }
  /** Prints the search's lines; returns its best move. */
  private info(job: { fen: string; go: string; multipv: number }): string {
    const depth = Number(/depth (\d+)/.exec(job.go)![1])
    const k = key(job.fen)
    const line = (i: number, v: Value, pv: string) =>
      this.say(`info depth ${depth} seldepth ${depth} multipv ${i + 1} score ${uciScore(v)} nodes 1 pv ${pv}`)
    const searchmoves = /searchmoves (.*)$/.exec(job.go)?.[1].split(' ')
    if (searchmoves) {
      let entry = SCORES[k]
      if (!entry && engine.lenient) entry = { moves: {}, best: [searchmoves[0], 0] }
      check(entry, 'Searched an unexpected position ' + job.fen)
      check(searchmoves.length === job.multipv, 'MultiPV does not match the candidate moves')
      const lines = searchmoves.map((m) => [m, entry.moves[m] ?? 0] as const).sort((a, b) => rank(b[1]) - rank(a[1]))
      lines.forEach(([m, v], i) => line(i, v, m))
      return lines[0][0]
    }
    let lines: [Value, string][] | undefined = LINES[k]
    if (!lines && SCORES[k]) lines = [[SCORES[k].best[1], SCORES[k].best[0]]]
    if (!lines && engine.lenient) lines = new Chess(job.fen).moves({ verbose: true }).slice(0, 3).map((m) => [0, m.lan])
    check(lines?.length, 'Searched an unexpected position ' + job.fen)
    lines.slice(0, job.multipv).forEach(([v, pv], i) => line(i, v, pv))
    return lines[0][1].split(' ')[0]
  }
  answer() {
    const job = this.pending
    if (!job) return
    this.pending = null
    this.say('bestmove ' + this.info(job))
  }
  static release() {
    engine.hold = false
    for (const w of engine.workers) w.answer()
  }
}

// ---- games ------------------------------------------------------------------------------

const when = Date.parse('2025-06-01T12:00:00Z')
const GAMES: [string, string][] = [
  // Your opponents' deviations.
  ['devgame1', 'e4 e5 Nf3 d6 d4 exd4 Qxd4 Nc6 Qd1 Nf6'], // good, good, then a mistake (your third move)
  ['devgame2', 'e4 e5 Nf3 d6 Bc4 Nf6 Ng5 d5'], // good, then a mistake (your second move)
  ['devgame3', 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4'], // no mistake
  ['devgame7', 'e4 e5 Nf3 d6 d4 Bg4 dxe5'], // no mistake
  ['devgame8', 'e4 e5 Nf3 d6 d4 exd4 Qxd4 Nc6 Qd1 Be7'], // the same mistake as devgame1
  ['devgame9', 'e4 e5 Nf3 f6 Nxe5 fxe5'], // misses a (scripted) mate
  // Your own departures, the newest games, for Last few encounters: 2.Bc4 twice, 2.c3, and
  // 3.Bd3 where 3.Qh5 mates.
  ['depgame1', 'e4 e5 Bc4 Nf6'],
  ['depgame2', 'e4 e5 Bc4 Nc6'],
  ['depgame3', 'e4 c5 c3 d5'],
  ['depgame4', 'e4 f6 d4 g5 Bd3'],
]

const BOOK = '[Event "Main"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *\n\n[Event "Sicilian"]\n\n1. e4 c5 2. Nf3 d6 *\n\n' +
  '[Event "Odd"]\n\n1. e4 f6 2. d4 g5 3. Nc3 *\n'

async function run() {
  const request: { onerror?: () => void } = {}
  Object.defineProperty(window, 'indexedDB', { value: { open: () => request } })
  Object.defineProperty(window, 'localStorage', { value: null })
  Object.defineProperty(navigator, 'storage', { value: undefined })
  Object.defineProperty(window, 'Worker', { value: FakeStockfish })
  history.replaceState(null, '', '#/practice')
  await import('../src/main')
  const { store, saveFile, saveProgress } = await import('../src/storage/slots')
  const { analysis } = await import('../src/engine/analysis')
  const inside = analysis as unknown as { watched: Map<string, number>; watchedLines: Map<string, unknown> }
  await waitFor(() => request.onerror, 'Database open did not start')
  request.onerror!()
  await waitFor(() => document.querySelector('.import-panel'), 'Temporary library did not open')
  const kv = store()
  check(!kv.persistent, 'Expected temporary storage')

  const slot = { color: 'w', id: 'feed00000000cafe' } as const
  await saveFile(kv, 'practice', slot, 'Mine.pgn', BOOK)
  await saveProgress(kv, slot, {}, { savedAt: when, moves: [1] })
  const { saveGameUsername } = await import('../src/storage/gameUsernames')
  saveGameUsername('lichess', 'Fixture')
  const fetchBefore = window.fetch
  let downloads = 0
  let step = 'setup'
  const downloadSteps: string[] = []
  window.fetch = async (input, init) => {
    const { url } = new Request(input, init)
    // The app's own files (sound samples) come from this test server.
    if (new URL(url).origin === location.origin) return fetchBefore(input, init)
    downloads++
    downloadSteps.push(step)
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
    const openFilters = async () => {
      check(filters(), 'No filters here')
      if (!filters().hidden && visible(filters())) return
      button('Filters').click()
      await waitFor(() => !filters().hidden && visible(filters()), 'Filters did not open')
    }
    const closeFilters = async () => {
      const view = find('View board')
      if (phone && view && visible(view)) view.click()
      await pause(50)
    }
    check(modes()[0]?.textContent === 'Last few encounters', 'Missing Last few encounters')
    if (modes()[0].ariaPressed !== 'true') modes()[0].click()
    await waitFor(() => modes()[0].ariaPressed === 'true', 'Could not choose Last few encounters')
    button('Load all games', provider()).click()

    step = 'encounters'
    // ---- 1. Last few encounters: the Stockfish area -------------------------------------
    const rows = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.departure-board:not(.deviation-board) .departure-groups .game-row'))
    const labelOf = (r: HTMLElement) => r.querySelector('.position-label')!.textContent!
    await waitFor(() => rows().length === 3, () => 'Wrong departures: ' + rows().map((r) => r.innerText).join(' | '), 8000)
    await closeFilters()
    const board = () => document.querySelector<HTMLElement>('.departure-board .analysis-board')
    const where = (): 'A' | 'B' | 'C' | '?' => {
      const label = board()?.ariaLabel ?? ''
      return label.includes('c5') ? 'B' : label.includes('g5') ? 'C' : label.includes('e5') ? 'A' : '?'
    }
    const rowFor = (name: 'A' | 'B' | 'C') => rows().find((r) => {
      const text = labelOf(r)
      return name === 'B' ? text.includes('c5') : name === 'C' ? text.includes('g5') : !text.includes('c5') && !text.includes('g5')
    })!
    await waitFor(() => where() === 'A', () => 'First position is not 1.e4 e5: ' + board()?.ariaLabel)

    const areas = () => Array.from(document.querySelectorAll<HTMLElement>('.engine-area'))
    const area = () => {
      const shown = areas().filter(visible)
      check(shown.length === 1, `Expected one visible Stockfish area, found ${shown.length}`)
      return shown[0]
    }
    const toggle = () => area().querySelector<HTMLButtonElement>('.eval-toggle[role=switch]')!
    const lineText = (li: Element) => li.querySelector('.eval')!.textContent + '|' + li.querySelector('.engine-pv')!.textContent
    const shownLines = () => Array.from(area().querySelectorAll('.engine-lines li')).map(lineText)
    const score = () => area().querySelector('.eval-score')?.textContent
    const status = () => area().querySelector('.eval-status')?.textContent
    const fill = () => document.querySelector<HTMLElement>('.departure-board .eval-frame[data-bar] .eval-fill')
    const side = () => document.querySelector<HTMLElement>('.engine-slot > .engine-area[data-place=side]')
    const under = () => document.querySelector<HTMLElement>('.departure-board .position-diagram > .engine-area[data-place=under]')
    const searchesAt = (fen: string) => engine.searches.filter((s) => s.endsWith('@ ' + key(fen)))

    // Whenever the page changes, every line on screen belongs to the board's position.
    const violations: string[] = []
    const inspect = () => {
      const shown = areas().filter(visible)
      if (shown.length > 1) violations.push('two visible Stockfish areas')
      const at = where()
      if (at === '?') return
      for (const a of shown) {
        for (const li of a.querySelectorAll('.engine-lines li')) {
          if (!SHOWN[at].includes(lineText(li))) violations.push(at + ': ' + lineText(li))
        }
      }
    }
    const observer = new MutationObserver(inspect)
    observer.observe(document.querySelector('#root')!, {
      subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-label', 'data-on', 'class'],
    })

    check(side() && under(), 'Missing a Stockfish area')
    // Stacked (a phone, or a Review panel under 42rem): the board's own rules put the panels
    // under it, and the area under the board. Otherwise at the top of the panel beside it.
    const stacked = () => getComputedStyle(document.querySelector('.departure-board')!).display === 'flex'
    check(!phone || stacked(), 'A phone does not stack the board')
    check(stacked() ? visible(under()) && !visible(side()) : visible(side()) && !visible(under()),
      'The Stockfish area is in the wrong place for this screen')
    check(toggle().getAttribute('aria-checked') === 'false' && toggle().textContent!.trim() === 'Evaluation', 'Switch not off by default')
    check(area().querySelector('.engine-hint')?.textContent === 'Score and best lines', 'Missing the hint while off')
    check(!document.querySelector('.engine-lines') && !document.querySelector('.eval-frame[data-bar]'), 'Lines or bar shown while off')
    // With the switch off, what follows it moves up to it: measured from the switch's row,
    // which a narrow column wraps with its hint.
    const engineSlot = () => side()!.parentElement!
    const head = () => area().querySelector<HTMLElement>('.engine-head')!
    const nextBelow = () => {
      if (!stacked()) return engineSlot().nextElementSibling!
      const switchRow = head().getBoundingClientRect()
      return Array.from(document.querySelectorAll<HTMLElement>('.departure-board > *'))
        .filter((el) => visible(el) && el.getBoundingClientRect().top >= switchRow.top)
        .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0]
    }
    if (stacked()) {
      // Stacked: the board, its navigation right under it, then the Evaluation (boardLayout.css).
      const board = document.querySelector('.departure-board .eval-frame')!.getBoundingClientRect()
      const nav = document.querySelector('.departure-board > .position-nav')!.getBoundingClientRect()
      check(board.bottom <= nav.top + 1 && nav.bottom <= head().getBoundingClientRect().top + 1,
        'Stacked order is not board, navigation, Evaluation')
    }
    const gap = () => Math.round(nextBelow().getBoundingClientRect().top - head().getBoundingClientRect().bottom)
    const offGap = gap()
    metrics.push({ phase: 'off', stacked: stacked(), next: nextBelow().className, offGap,
      head: Math.round(head().getBoundingClientRect().height) })
    check(offGap >= 0 && offGap <= 40, `${offGap}px between the switch and what follows while off (${nextBelow().className})`)
    if (!stacked()) {
      // The panel right of the board: the Deviations list, with the position's details under
      // the board.
      const panel = engineSlot().parentElement!
      const expected = 'position-ranking'
      const board = document.querySelector('.departure-board .position-diagram')!.getBoundingClientRect()
      const box = panel.getBoundingClientRect()
      metrics.push({ phase: 'engine-panel', panel: panel.className, board: [Math.round(board.left), Math.round(board.right)],
        panelLeft: Math.round(box.left), panelTop: Math.round(box.top), switchTop: Math.round(toggle().getBoundingClientRect().top) })
      check(panel.classList.contains(expected), `The Stockfish area is in ${panel.className}, not .${expected}`)
      check(!engineSlot().previousElementSibling, 'The Stockfish area is not first in its panel')
      check(box.left >= board.right - 1 && box.top < board.bottom, 'The Stockfish area is not in the panel right of the board')
      check(toggle().getBoundingClientRect().top - box.top < 40, 'The switch is not at the top of the right panel')
    } else {
      const shownBoard = document.querySelector('.departure-board .eval-frame')!.getBoundingClientRect()
      check(toggle().getBoundingClientRect().top >= shownBoard.bottom - 1, 'The switch is not under the board')
    }
    await pause(300)
    check(!engine.searches.some((s) => s.includes('mpv3')), 'Searched lines while off')
    checkWidth('off')
    window.scrollTo(0, 0)
    await snap('encounters-off')

    // On, from the keyboard: Tab reaches the switch and Space turns it on.
    let keyboard = false
    {
      const tabbable = Array.from(document.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), summary, [tabindex]'))
        .filter((el) => el.tabIndex >= 0 && visible(el))
      const at = tabbable.indexOf(toggle())
      check(at > 0, 'The switch is not in the tab order')
      const from = tabbable[at - 1]
      metrics.push({ phase: 'tab-from', element: from.tagName + '.' + from.className + ' ' + (from.textContent ?? '').trim().slice(0, 30),
        inDiagram: !!from.closest('.position-diagram') })
      from.focus()
      if (await press('Tab')) {
        check(document.activeElement === toggle(), 'Tab did not reach the switch: ' + document.activeElement?.outerHTML.slice(0, 80))
        await press('Space')
        keyboard = true
      } else {
        toggle().click()
      }
    }
    await waitFor(() => toggle().getAttribute('aria-checked') === 'true', 'The switch did not turn on')
    await waitFor(() => shownLines().length === 3, () => 'Lines did not arrive: ' + shownLines().join(' / '))
    check(JSON.stringify(shownLines()) === JSON.stringify(SHOWN.A), 'Wrong lines for 1.e4 e5: ' + shownLines().join(' / '))
    await waitFor(() => score() === '+0.30' && status() === 'Depth ' + analysis.depth, () => `Wrong readout: ${score()} ${status()}`)
    check(fill() && Number(fill()!.style.getPropertyValue('--white')) > 0.5, 'Missing or wrong evaluation bar')
    check(searchesAt(A).some((s) => s.includes('mpv3') && !s.includes('searchmoves')), 'No three-line search for 1.e4 e5')
    check(area().querySelector('.engine-lines')!.ariaLabel === 'Stockfish’s best lines', 'Lines not labelled')
    check(toggle().getAttribute('aria-describedby') === area().querySelector('.eval-readout')!.id, 'Switch not described by the score')
    if (keyboard) check(document.activeElement === toggle(), 'Focus left the switch')
    const onGap = gap()
    check(onGap > offGap + 60, `The lines did not push the list down (${offGap} → ${onGap})`)
    checkWidth('on')
    metrics.push({ phase: 'on', phone, keyboard, offGap, onGap, searchesAtA: searchesAt(A).length })
    window.scrollTo(0, 0)
    await snap('encounters-on')

    // Next position: the lines follow the board.
    const nextButton = () => document.querySelector<HTMLButtonElement>('.departure-board .position-nav [aria-label="Next position"]')!
    nextButton().click()
    await waitFor(() => where() !== 'A', 'Next did not move')
    const second = where() as 'B' | 'C'
    await waitFor(() => JSON.stringify(shownLines()) === JSON.stringify(SHOWN[second]), () => `Wrong lines for ${second}: ` + shownLines().join(' / '))

    // A search stopped half-way: its late lines reach no position. Deeper, every position
    // needs a new search: hold the engine on B, then leave B for C before it answers.
    rowFor('A').click()
    await waitFor(() => where() === 'A' && JSON.stringify(shownLines()) === JSON.stringify(SHOWN.A), 'Cached lines for 1.e4 e5 not shown')
    const depthBefore = analysis.depth
    analysis.setDepth(depthBefore + 4)
    await waitFor(() => status() === 'Depth ' + analysis.depth && JSON.stringify(shownLines()) === JSON.stringify(SHOWN.A),
      () => 'No new search at the new depth: ' + status())
    engine.hold = true
    engine.lateOnStop = true
    const bBefore = searchesAt(B).length
    rowFor('B').click()
    await waitFor(() => where() === 'B', 'Did not select 1.e4 c5')
    await waitFor(() => searchesAt(B).length > bBefore, 'No search for 1.e4 c5')
    check(shownLines().every((l) => SHOWN.B.includes(l)), 'Lines of another position on 1.e4 c5')
    const lateBefore = engine.late
    const cBefore = searchesAt(C).length
    rowFor('C').click()
    await waitFor(() => where() === 'C', 'Did not select the mate position')
    await waitFor(() => engine.late > lateBefore, 'The search for 1.e4 c5 was not stopped')
    await waitFor(() => searchesAt(C).length > cBefore, 'No search for the mate position')
    const lateB = analysis.linesOf(B, 3)
    check(!lateB || lateB.lines.every((l) => l.depth < analysis.depth), 'Late lines of a stopped search were kept at full depth')
    check(shownLines().length === 0 || shownLines().every((l) => SHOWN.C.includes(l)), 'Stale lines on the mate position: ' + shownLines().join(' / '))
    engine.lateOnStop = false
    FakeStockfish.release()
    await waitFor(() => JSON.stringify(shownLines()) === JSON.stringify(SHOWN.C), () => 'Wrong lines for the mate position: ' + shownLines().join(' / '))
    await waitFor(() => score() === '#1', () => 'Mate not shown: ' + score())
    check(Number(fill()!.style.getPropertyValue('--white')) >= 0.99, 'Bar not full for a mate for White')
    checkWidth('mate')
    window.scrollTo(0, 0)
    await snap('encounters-mate')
    rowFor('B').click()
    await waitFor(() => JSON.stringify(shownLines()) === JSON.stringify(SHOWN.B), () => 'Wrong lines after the stop: ' + shownLines().join(' / '))
    check(score() === '+0.35', 'Wrong score for 1.e4 c5: ' + score())
    analysis.setDepth(depthBefore)

    // Off, from the keyboard (Enter): everything but the switch goes, the list moves back up,
    // and the engine is no longer asked for anything.
    toggle().focus()
    if (!(await press('Enter'))) toggle().click()
    await waitFor(() => toggle().getAttribute('aria-checked') === 'false', 'The switch did not turn off')
    await waitFor(() => !document.querySelector('.engine-lines') && !fill(), 'Lines or bar stayed after turning off')
    check(area().querySelector('.engine-hint'), 'Hint missing after turning off')
    check(Math.abs(gap() - offGap) <= 2, `The list did not move back up (${gap()} vs ${offGap})`)
    await waitFor(() => inside.watchedLines.size === 0 && inside.watched.size === 0, 'Watches remain after turning off')
    const quiet = engine.searches.length
    await pause(300)
    check(engine.searches.length === quiet, 'Searched after turning off')

    step = 'quiz'
    // The quiz shows no lines, even with the switch on.
    toggle().click()
    await waitFor(() => shownLines().length === 3, 'Lines did not come back')
    // The Learn and Quiz switch is in the page heading, on every screen.
    const quiz = document.querySelector<HTMLInputElement>('input[name=game-mode][value=Quiz]')
    check(visible(quiz), 'Missing the quiz switch')
    quiz.click()
    await waitFor(() => document.querySelector('.game-results[data-quiz]'), 'Quiz did not start')
    await pause(400)
    // The quiz has the same Evaluation, first in its card, with a switch of its own: off, so no
    // lines and no searches until you turn it on.
    const quizArea = document.querySelector<HTMLElement>('.game-quiz .departure-info > .engine-area[data-place=top]')
    check(quizArea && visible(quizArea) && quizArea.querySelector('.eval-toggle')!.getAttribute('aria-checked') === 'false',
      'The quiz has no Evaluation, or it is on')
    check(!document.querySelector('.engine-lines') && !document.querySelector('.engine-slot') && !document.querySelector('.eval-frame[data-bar]'),
      'Stockfish lines in the quiz')
    const quizSearches = engine.searches.length
    await pause(300)
    check(engine.searches.length === quizSearches, 'Searching during the quiz')
    await snap('quiz')
    document.querySelector<HTMLInputElement>('input[name=game-mode][value=Learn]')!.click()
    await waitFor(() => !document.querySelector('.game-results[data-quiz]') && board(), 'Quiz did not end')
    await waitFor(() => areas().some(visible) && toggle().getAttribute('aria-checked') === 'true' && shownLines().length === 3,
      'The switch or lines did not come back after the quiz')

    step = 'continuation'
    // The continuation board after your prepared move: the same area follows that board.
    observer.disconnect()
    check(violations.length === 0, 'Lines on the wrong position: ' + violations.slice(0, 5).join(' / '))
    engine.lenient = true
    rowFor('A').click()
    await waitFor(() => where() === 'A', 'Could not return to 1.e4 e5')
    const keyboardEntry = document.querySelector<HTMLDetailsElement>('.departure-board details.move-keyboard')
    if (keyboardEntry && !keyboardEntry.open) keyboardEntry.querySelector('summary')!.click()
    const moveInput = () => document.querySelector<HTMLInputElement>('.departure-board input[aria-label="Your move"]')!
    await waitFor(() => visible(moveInput()), 'Missing the move field')
    const lineSearches = () => engine.searches.filter((s) => s.includes('mpv3') && !s.includes('searchmoves'))
    const searchedBefore = lineSearches().length
    moveInput().value = 'Nf3'
    moveInput().form!.requestSubmit()
    // The continuation board's label names its line: "1.e4 e5 2.Nf3 · Black to move".
    await waitFor(() => board()?.ariaLabel?.includes('2.Nf3'), () => 'The prepared move did not play: ' + board()?.ariaLabel, 6000)
    await waitFor(() => lineSearches().length > searchedBefore && shownLines().length > 0, 'No lines for the continuation board', 8000)
    const lastFen = lineSearches().at(-1)!.split(' @ ')[1]
    check(new Chess(lastFen + ' 0 1').get('f3')?.type === 'n', 'Lines searched for a position without 2.Nf3: ' + lastFen)
    metrics.push({ phase: 'continuation', lastFen, lines: shownLines() })
    await snap('continuation')

    step = 'deviations'
    // ---- 2. Opponent deviations: the positions where you made a mistake -----------------
    engine.lenient = false
    // Held, so the first scoring search is still running when the starting board asks for its
    // lines (boards wait WATCH_DELAY before searching).
    engine.hold = true
    const switched = engine.searches.length
    await openFilters()
    button('Opponent deviations', filters()).click()
    await waitFor(() => modes()[2].ariaPressed === 'true', 'Mode did not switch')
    await closeFilters()
    const summary = () => document.querySelector<HTMLElement>('.deviation-summary')!
    const text = () => summary()?.innerText.replace(/\s+/g, ' ') ?? ''
    await waitFor(() => text().includes('Opponent left prep first in 6 of 10 games'), () => 'Wrong deviation count: ' + text(), 8000)
    const scoreStatus = () => document.querySelector<HTMLElement>('.deviation-engine')?.innerText.replace(/\s+/g, ' ') ?? ''
    // The board on screen comes first: its lines interrupt scoring, which then carries on.
    const startLines = (s: string) => s.includes('mpv3') && s.endsWith('@ ' + key(START))
    await waitFor(() => engine.searches.slice(switched).some(startLines),
      () => 'The starting board’s lines did not interrupt scoring: ' + engine.searches.slice(switched).join(' / '), 8000)
    FakeStockfish.release()
    // Every position in your next 2 moves is scored without asking.
    await waitFor(() => scoreStatus().startsWith('All scored 7 / 7'), () => 'Scoring did not finish: ' + scoreStatus(), 8000)
    {
      const since = engine.searches.slice(switched)
      const lines = since.findIndex(startLines)
      check(lines > 0 && since.slice(0, lines).every((s) => s.startsWith('go depth 12 ')) &&
        since.slice(lines + 1).some((s) => s.startsWith('go depth 12 ')), 'Wrong order of searches: ' + since.join(' / '))
    }
    const devRows = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.deviation-board .departure-groups .game-row'))
    const label = (r: HTMLElement) => r.querySelector('.position-label')!.textContent
    await waitFor(() => devRows().length === 2, () => 'Wrong positions: ' + devRows().map(label).join(' | '))
    // The latest mistake first: the missed mate, then 4.Ng5.
    check(devRows().map(label).join(' | ') === '1.e4 e5 2.Nf3 f6 | 1.e4 e5 2.Nf3 d6 3.Bc4 Nf6', 'Wrong positions: ' + devRows().map(label).join(' | '))
    check(devRows().every((r) => r.innerText.includes('1 of 1')) && devRows()[0].ariaPressed === 'true', 'Wrong rows: ' + devRows().map((r) => r.innerText).join(' | '))
    check(document.querySelector('.position-nav strong')?.textContent === 'Position 1 of 2', 'Wrong position counter')
    // The same Evaluation, still on (the shared switch): the bar and the lines follow this board.
    await waitFor(() => document.querySelector('.deviation-board .engine-area') && toggle().getAttribute('aria-checked') === 'true' &&
      document.querySelector('.deviation-board .eval-frame[data-bar] .eval-bar'), 'The Evaluation did not stay on in Opponent deviations')
    await waitFor(() => inside.watchedLines.size === 1 && shownLines().length > 0, 'No lines for the deviation board', 8000)
    const diagram = () => document.querySelector<HTMLElement>('.deviation-board .position-diagram')!
    const playable = () => diagram().querySelector<HTMLElement>('.analysis-board')!
    const arrows = (tone: string) => Array.from(diagram().querySelectorAll(`.arrow-${tone}`)).map(arrowSquares).join(',')
    const info = () => document.querySelector<HTMLElement>('.deviation-board .deviation-info')!
    const flatInfo = () => info().innerText.replace(/\s+/g, ' ')
    const safe = (a: HTMLAnchorElement | null | undefined) => !!a && a.target === '_blank' && a.rel.includes('noopener') && a.rel.includes('noreferrer')
    const games = () => Array.from(document.querySelectorAll<HTMLButtonElement>('.deviation-games .game-row'))
    const context = () => info().querySelector<HTMLElement>('.dev-context')!
    const choices = () => Array.from(info().querySelectorAll<HTMLLabelElement>('.add-response .dev-choices label'))
      .map((l) => (l.querySelector('input')!.checked ? '*' : '') + l.textContent)

    // A missed mate is a mistake, not a pawn loss: your move red, Stockfish's blue.
    check(cgPlacement(diagram()) === placementOf(fenAfter(['e4', 'e5', 'Nf3', 'f6'])) && arrows('mistake') === 'f3e5' && arrows('engine') === 'f1c4' &&
      !arrows('played') && cgLastMove(diagram()) === 'f6 f7', 'Wrong board for the missed mate')
    check(playable().ariaLabel?.startsWith('Position 1, White to move · 1.e4 e5 2.Nf3 f6'), 'Wrong board label: ' + playable().ariaLabel)
    const chip = info().querySelector('.dev-reply .dev-chip')!
    check(chip.textContent === 'Mistake · Missed mate' && !/\d/.test(chip.textContent!), 'Mate shown as a pawn loss: ' + chip.textContent)
    check(flatInfo().includes('You played 3.Nxe5 ×1') && flatInfo().includes('Stockfish 3.Bc4') &&
      flatInfo().includes('Deviation 2…f6 instead of 2…Nc6'), 'Wrong details: ' + flatInfo())
    // Right after the deviation, a response can be added: your mistake is named so, and
    // Stockfish's move is the one offered.
    info().querySelector<HTMLElement>('.add-response > summary')!.click()
    await waitFor(() => info().querySelector<HTMLDetailsElement>('.add-response')!.open, 'Add a response did not open')
    check(choices().join('|') === 'Nxe5 Your move · mistake|*Bc4 Stockfish|Another move', 'Mistake offered first: ' + choices().join('|'))
    // Its game, opened from the list: the moves since the deviation, each side's role marked.
    check(games().length === 1, 'Expected the game with the missed mate')
    games()[0].click()
    await waitFor(() => games()[0].ariaPressed === 'true' && context(), 'The game did not open')
    check(context().querySelector('.ctx-deviation')?.textContent === '2…f6' && context().querySelector('.ctx-mistake')?.textContent?.startsWith('3.Nxe5'),
      'Deviation and mistake not marked in the moves: ' + context().innerText)
    check(getComputedStyle(context().querySelector('.ctx-deviation')!).borderTopStyle === 'dashed', 'The deviation is not set apart')
    check(getComputedStyle(context().querySelector('.ctx-mistake')!).color !== getComputedStyle(context()).color, 'The mistake is not set apart')
    check(safe(info().querySelector<HTMLAnchorElement>('a[href="https://lichess.org/devgame9"]')), 'Missing the mate game link')
    checkWidth('mate')
    await snap('focus-mate')

    // The next position, from the keyboard: 4.Ng5, your second move after 2…d6.
    devRows()[0].focus()
    devRows()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
    await waitFor(() => devRows()[1].ariaPressed === 'true' && document.activeElement === devRows()[1], 'Arrow keys did not move')
    const NG5 = fenAfter(['e4', 'e5', 'Nf3', 'd6', 'Bc4', 'Nf6'])
    await waitFor(() => cgPlacement(diagram()) === placementOf(NG5), 'Board is not the position before 4.Ng5')
    check(arrows('mistake') === 'f3g5' && arrows('engine') === 'd2d3' && !arrows('played'), 'Wrong arrows for 4.Ng5')
    check(cgLastMove(diagram()) === 'f6 g8', 'Wrong last move for 4.Ng5: ' + cgLastMove(diagram()))
    check(flatInfo().includes('You played 4.Ng5 ×1 Mistake −1.40') && flatInfo().includes('Stockfish 4.d3') &&
      flatInfo().includes('Deviation 2…d6 instead of 2…Nc6') && !info().querySelector('.add-response'), 'Wrong details for 4.Ng5: ' + flatInfo())
    games()[0].click()
    await waitFor(() => context(), 'The 4.Ng5 game did not open')
    check(/^2…d6 3\.Bc4 Nf6 4\.Ng5 Mistake −1\.40$/.test(context().innerText.replace(/\s+/g, ' ').trim()), 'Wrong moves to 4.Ng5: ' + context().innerText)
    check(safe(info().querySelector<HTMLAnchorElement>('a[href="https://lichess.org/devgame2"]')), 'Missing the 4.Ng5 game link')
    await snap('focus-second')

    // The move window counts your own moves after the deviation: the third is 5.Qd1, the same
    // mistake in two games.
    const windowSelect = () => document.querySelector<HTMLSelectElement>('.reply-settings select')!
    await openFilters()
    check(windowSelect().value === '2', 'Wrong default window')
    choose(windowSelect(), '3')
    await closeFilters()
    await waitFor(() => devRows().length === 3 && scoreStatus().startsWith('All scored 8 / 8'), () => 'Window 3: ' + devRows().map(label).join(' | '))
    check(label(devRows()[0])!.endsWith('4.Qxd4 Nc6') && devRows()[0].innerText.includes('2 of 2'), 'Most mistakes first: ' + devRows().map((r) => r.innerText).join(' | '))
    check(text().includes('4 mistakes in 4 games'), 'Wrong total: ' + text())
    devRows()[0].click()
    await waitFor(() => devRows()[0].ariaPressed === 'true', 'Could not select 5.Qd1')
    const QD1 = fenAfter(['e4', 'e5', 'Nf3', 'd6', 'd4', 'exd4', 'Qxd4', 'Nc6'])
    await waitFor(() => cgPlacement(diagram()) === placementOf(QD1), 'Board is not the position before 5.Qd1')
    check(arrows('mistake') === 'd4d1' && arrows('engine') === 'd4e3' && cgLastMove(diagram()) === 'b8 c6', 'Wrong board for 5.Qd1')
    check(flatInfo().includes('You played 5.Qd1 ×2 Mistake −1.10') && flatInfo().includes('Stockfish 5.Qe3'), 'Wrong details for 5.Qd1: ' + flatInfo())
    check(games().map((g) => g.innerText.replace(/\s+/g, ' ')).every((g) => g.includes('5.Qd1 Mistake −1.10')) && games().length === 2 &&
      games()[0].innerText.includes('Opponent5') && games()[1].innerText.includes('Opponent1'), 'Wrong games for 5.Qd1')
    games()[0].click()
    await waitFor(() => context(), 'The 5.Qd1 game did not open')
    check(/^2…d6 3\.d4 exd4 4\.Qxd4 Nc6 5\.Qd1 Mistake −1\.10$/.test(context().innerText.replace(/\s+/g, ' ').trim()), 'Wrong moves to the mistake: ' + context().innerText)
    check(safe(info().querySelector<HTMLAnchorElement>('a[href="https://lichess.org/devgame8"]')), 'Missing safe link for devgame8')
    await snap('focus-later')
    await openFilters()
    choose(windowSelect(), '1')
    await closeFilters()
    await waitFor(() => devRows().length === 1 && label(devRows()[0]) === '1.e4 e5 2.Nf3 f6', () => 'Window 1: ' + devRows().map(label).join(' | '))
    await openFilters()
    choose(windowSelect(), '2')
    await closeFilters()
    await waitFor(() => devRows().length === 2, 'Window 2 again')

    // Stockfish off: nothing is scored, with a way to turn it on.
    analysis.setEnabled(false)
    await waitFor(() => find('Turn on Stockfish', document.querySelector('.deviation-engine')!), 'No way to turn Stockfish on here')
    find('Turn on Stockfish', document.querySelector('.deviation-engine')!)!.click()
    await waitFor(() => scoreStatus().startsWith('All scored 7 / 7'), () => 'Stockfish did not turn on: ' + scoreStatus())

    // Layout: board first and fully visible, nothing covered, no sideways scrolling.
    window.scrollTo(0, 0)
    devRows()[0].click()
    await waitFor(() => devRows()[0].ariaPressed === 'true', 'Could not reselect 2…f6')
    {
      const b = diagram().querySelector('.eval-frame')!.getBoundingClientRect()
      const s = summary().getBoundingClientRect()
      const i = info().getBoundingClientRect()
      const r = document.querySelector('.deviation-board .position-ranking')!.getBoundingClientRect()
      // Stacked by the board's own rules on a phone or in a Review panel under 42rem.
      const devStacked = getComputedStyle(document.querySelector('.deviation-board')!).display === 'flex'
      metrics.push({ phase: 'focus-layout', phone, devStacked, board: [Math.round(b.top), Math.round(b.bottom)], summaryTop: Math.round(s.top), infoTop: Math.round(i.top), rankingTop: Math.round(r.top) })
      if (phone) check(b.bottom <= i.top + 1 && i.bottom <= r.top + 1 && r.bottom <= s.top + 1, 'Phone order is not board, details, positions, summary')
      else if (devStacked) check(b.bottom <= i.top + 1, 'Details are not under the stacked board')
      else check(r.left >= b.right - 1 && b.bottom <= i.top + 1, 'Positions are not beside the board, or details not under it')
      for (const control of [...devRows(), ...games(), info().querySelector<HTMLElement>('.add-response > summary')!]) {
        control.scrollIntoView({ block: 'center' })
        const box = control.getBoundingClientRect()
        const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        check(top && (top === control || control.contains(top) || (top.contains(control) && top.tagName === 'LABEL')),
          `${control.textContent?.trim()} is covered by ${top?.className}`)
      }
      window.scrollTo(0, 0)
    }

    step = 'both'
    // ---- 3. Both: back to Last few encounters with the lines, then leave -----------------
    await openFilters()
    button('Last few encounters', filters()).click()
    await waitFor(() => modes()[0].ariaPressed === 'true', 'Did not switch back')
    await closeFilters()
    await waitFor(() => board() && areas().some(visible) && toggle().getAttribute('aria-checked') === 'true', 'The switch was not kept')
    const back = where()
    check(back !== '?', 'Unknown position after switching back: ' + board()?.ariaLabel)
    await waitFor(() => JSON.stringify(shownLines()) === JSON.stringify(SHOWN[back]), () => 'Lines did not come back: ' + shownLines().join(' / '))
    check(!document.querySelector('.deviation-board'), 'Opponent deviations outside its mode')
    checkWidth('both')
    window.scrollTo(0, 0)
    await snap('both')
    location.hash = '#/practice'
    await waitFor(() => !document.querySelector('.engine-area'), 'Stockfish area stayed after leaving')
    await waitFor(() => inside.watchedLines.size === 0 && inside.watched.size === 0, 'The engine is still watched after leaving')
    const left = engine.searches.length
    await pause(300)
    check(engine.searches.length === left, 'Searching after leaving Review')
    check(downloads === 1, 'Games were downloaded again: ' + downloadSteps.join(', '))
    metrics.push({ phase: 'done', downloads, downloadSteps, searches: engine.searches.length, late: engine.late, violations })
  } finally {
    window.fetch = fetchBefore
  }
}

const result = document.querySelector('#result')!
run().then(
  () => {
    document.title = result.textContent = 'PASS — review focus and Stockfish lines tests'
  },
  (error: Error) => {
    document.title = result.textContent = `FAIL — ${error.message}`
    console.error(error)
  },
)
