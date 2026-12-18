// Harness for the Review layout, notice and Quiz checks, driven over the DevTools protocol by
// tests/drivers/review-drive.mjs (see tests/drivers/README.md). It runs the real app on its own origin,
// in a throwaway browser profile, with synthetic data only: repertoires saved through the
// app's own storage, a Lichess stand-in that answers per username (newline-delimited JSON, like
// https://lichess.org/api#tag/Games/operation/apiGamesUser) and a scripted Stockfish worker.
// `?variant=changed` adds one more game with unreadable moves for SynthA.

import { Chess } from 'chess.js'

const variant = new URLSearchParams(location.search).get('variant') ?? 'base'
const harness = window as unknown as {
  __unexpected: string[]
  __requests: string[]
  /** Every search the engine was asked for in this page load. */
  __searches: string[]
  __seed(): Promise<void>
  __ready?: boolean
}
harness.__unexpected = []
harness.__requests = []
harness.__searches = []

// ---- games --------------------------------------------------------------------------------

const START = Date.parse('2026-11-01T12:00:00Z')
interface SiteGame {
  id: string
  createdAt: number
  variant: 'standard'
  status: 'resign'
  moves: string
  players: { white: { user: { name: string } }; black: { user: { name: string } } }
}

function legal(moves: string) {
  const game = new Chess()
  for (const san of moves.split(' ')) game.move(san)
  return moves
}

function gamesFor(name: string): SiteGame[] {
  const list: [string, string, 'w' | 'b'][] = []
  const add = (moves: string, times: number, side: 'w' | 'b' = 'w', unreadable = false) => {
    for (let i = 0; i < times; i++) list.push([unreadable ? moves : legal(moves), 'Opp' + String.fromCharCode(65 + (list.length % 6)), side])
  }
  // Your own departures (Learn and Quiz), most frequent first.
  add('e4 e5 Bc4 Nf6 d3 Bc5', 3)
  add('e4 c5 c3 d5 exd5 Qxd5', 2)
  add('e4 e6 d3 d5 Nd2 c5', 2)
  add('e4 e5 Nf3 Nc6 Bc4 Bc5 c3', 2)
  // Your opponents' deviations.
  add('e4 e5 Nf3 d6 d4 exd4 Nxd4 Nf6 Nc3 Be7', 2)
  add('e4 c5 Nf3 e6 d4 cxd4 Nxd4 a6 Bd3', 1)
  add('e4 d5 exd5 Qxd5 Nc3 Qa5 d4', 1)
  add('e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4 Re1', 1)
  // In book to the end, and games as Black.
  add('e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7 Re1', 1)
  add('e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6', 1, 'b')
  add('d4 Nf6 c4 g6 Nc3 Bg7', 2, 'b')
  // Unreadable move lists: SynthA has 4 (5 in the changed variant), SynthB 2, SynthC none.
  const broken = name === 'syntha' ? (variant === 'changed' ? 5 : 4) : name === 'synthb' ? 2 : 0
  for (let i = 0; i < broken; i++) list.push(['e4 e5 Nf3 Zz' + (i + 1), 'OppZ', 'w'])
  return list.map(([moves, opponent, side], i) => {
    const me = { user: { name: name === 'syntha' ? 'SynthA' : name === 'synthb' ? 'SynthB' : 'SynthC' } }
    const them = { user: { name: opponent } }
    return {
      id: name.slice(-1) + 'game' + String(i).padStart(3, '0'),
      createdAt: START + i * 3_600_000,
      variant: 'standard',
      status: 'resign',
      moves,
      players: side === 'w' ? { white: me, black: them } : { white: them, black: me },
    }
  })
}

const realFetch = window.fetch.bind(window)
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const request = new Request(input, init)
  const url = new URL(request.url)
  if (url.origin === location.origin) return realFetch(input, init)
  harness.__requests.push(request.method + ' ' + url.pathname + url.search)
  if (url.origin !== 'https://lichess.org') {
    harness.__unexpected.push(url.href)
    throw new TypeError('Failed to fetch')
  }
  const user = /^\/api\/games\/user\/([^/]+)$/.exec(url.pathname)
  let games: SiteGame[]
  if (user) {
    games = gamesFor(decodeURIComponent(user[1]).toLowerCase())
    const since = Number(url.searchParams.get('since') ?? -Infinity)
    const until = Number(url.searchParams.get('until') ?? Infinity)
    games = games.filter((g) => g.createdAt >= since && g.createdAt <= until)
    const color = url.searchParams.get('color')
    if (color) {
      const name = decodeURIComponent(user[1]).toLowerCase()
      games = games.filter((g) => g.players[color as 'white' | 'black'].user.name.toLowerCase() === name)
    }
    games.sort((a, b) => url.searchParams.get('sort') === 'dateAsc' ? a.createdAt - b.createdAt : b.createdAt - a.createdAt)
    const max = url.searchParams.get('max')
    if (max) games = games.slice(0, Number(max))
  } else if (url.pathname === '/api/games/export/_ids') {
    const ids = new Set((await request.text()).split(','))
    games = ['syntha', 'synthb', 'synthc'].flatMap(gamesFor).filter((g) => ids.has(g.id))
  } else {
    harness.__unexpected.push(url.href)
    return new Response('Not found', { status: 404 })
  }
  return new Response(games.map((g) => JSON.stringify(g)).join('\n') + '\n', {
    headers: { 'Content-Type': 'application/x-ndjson' },
  })
}) as typeof fetch

// ---- a scripted engine: the first legal move, a small edge for the side to move --------------
// Opponent deviations score your moves at depth 12, apart from Reduce and Evaluation (18): there,
// a move that isn't the engine's choice scores well below it, so there are mistakes to show.

class ScriptedStockfish {
  onmessage: ((event: { data: string }) => void) | null = null
  onerror: (() => void) | null = null
  private fen = ''
  private multipv = 1
  private closed = false
  constructor(readonly url: string) {}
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
    if (cmd === 'uci') this.say('id name ScriptedFish 1\nuciok')
    else if (cmd === 'isready') this.say('readyok')
    else if (cmd.startsWith('setoption name MultiPV value ')) this.multipv = Number(cmd.split(' ').at(-1))
    else if (cmd.startsWith('position fen ')) this.fen = cmd.slice('position fen '.length).split(' moves ')[0]
    else if (cmd.startsWith('go ')) {
      harness.__searches.push(cmd)
      const depth = Number(/depth (\d+)/.exec(cmd)?.[1] ?? 12)
      const legalMoves = new Chess(this.fen).moves({ verbose: true }).map((m) => m.from + m.to + (m.promotion ?? ''))
      const asked = /searchmoves (.*)$/.exec(cmd)?.[1].split(' ') ?? legalMoves.slice(0, this.multipv)
      if (!asked.length) {
        this.say('info depth 0 score mate 0')
        this.say('bestmove (none)')
        return
      }
      const top = depth === 12 && cmd.includes(' searchmoves ') ? -90 : 30
      asked.forEach((m, i) => this.say(`info depth ${depth} seldepth ${depth} multipv ${i + 1} score cp ${top - i * 60} nodes 1 pv ${m}`))
      this.say('bestmove ' + asked[0])
    }
  }
}
Object.defineProperty(window, 'Worker', { value: ScriptedStockfish })

// ---- repertoires --------------------------------------------------------------------------

const header = (title: string) => `[Event "${title}"]\n[Result "*"]\n\n`
const WHITE = [
  ['Ruy Lopez', '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O *'],
  ['Petroff', '1. e4 e5 2. Nf3 Nf6 3. Nxe5 d6 4. Nf3 Nxe4 5. d4 *'],
  ['Sicilian 2...d6', '1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 *'],
  ['Sicilian 2...Nc6', '1. e4 c5 2. Nf3 Nc6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 *'],
  ['French', '1. e4 e6 2. d4 d5 3. Nc3 Nf6 4. Bg5 *'],
].map(([t, m]) => header(t) + m).join('\n\n') + '\n'
const BLACK = [
  ['Najdorf', '1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 *'],
  ['Nimzo', '1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 *'],
].map(([t, m]) => header(t) + m).join('\n\n') + '\n'

harness.__seed = async () => {
  const { initStorage, saveFile, saveSettings } = await import('../src/storage/slots')
  const { saveGameUsername } = await import('../src/storage/gameUsernames')
  const kv = await initStorage()
  await saveFile(kv, 'practice', { color: 'w', id: 'aaaa000000000001' }, 'Synthetic White.pgn', WHITE)
  await saveFile(kv, 'practice', { color: 'b', id: 'bbbb000000000001' }, 'Synthetic Black.pgn', BLACK)
  // Silent test runs: no move sounds, whatever the browser does with audio.
  for (const slot of [{ color: 'w', id: 'aaaa000000000001' }, { color: 'b', id: 'bbbb000000000001' }] as const)
    await saveSettings(kv, slot, { sound: false } as Parameters<typeof saveSettings>[2])
  saveGameUsername('lichess', 'SynthA')
}

await import('../src/main')
harness.__ready = true
