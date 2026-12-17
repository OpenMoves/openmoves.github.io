import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { START_FEN } from '../src/pgn/types'
import { readAccount, syncAccount } from '../src/practice/accountHistory'
import { loadPublicGames } from '../src/practice/publicGames'
import { reviewGames } from '../src/practice/reviewGames'
import { buildRepertoire } from '../src/repertoire'
import { memoryKV, type KV } from '../src/storage/kv'

const account = { provider: 'chesscom', username: 'Robin' } as const
const index = 'https://api.chess.com/pub/player/robin/games/'
const month = index + '2024/02'
const when = Date.parse('2024-02-14T12:00:00Z')
const signal = new AbortController().signal
const rep = buildRepertoire(parsePgn('1.e4 e5 *').games)

function sample(n: number, black = false, empty = false) {
  const uuid = '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
  const prefix = 'https://www.chess.com/game/' + (empty ? 'daily' : 'live') + '/'
  const white = black ? 'Wren' : 'Robin'
  const blackName = black ? 'Robin' : 'Wren'
  const apiName = (name: string) => name === 'Wren' && !empty ? 'Finch' : name
  const moves = empty ? '' : '1. d4 d5 2. c4 c6 '
  let node = parsePgn('1.d4 d5 2.c4 c6 *').games[0].root
  while (node.children.length) node = node.children[0]
  return {
    url: prefix + n, uuid, end_time: when / 1000 + n, rules: 'chess',
    white: { username: apiName(white) }, black: { username: apiName(blackName) },
    fen: empty ? START_FEN : node.fen,
    pgn: '[White "' + white + '"]\n[Black "' + blackName + '"]\n[Result "1-0"]\n[Link "' + prefix + uuid + '"]\n\n' + moves + '1-0',
  }
}

let games: ReturnType<typeof sample>[]
const fetchArchive = vi.fn(async (url: string) => {
  if (url === index + 'archives') return Response.json({ archives: [month] })
  if (url === month) return Response.json({ games })
  throw new Error('Unexpected request')
})
const sync = (kv: KV) => syncAccount(kv, account, signal, () => {})

beforeEach(() => {
  fetchArchive.mockClear()
  vi.stubGlobal('fetch', fetchArchive)
  games = [sample(1), sample(2, true), sample(3), sample(4, false, true), sample(5, true, true)]
})
afterEach(() => vi.unstubAllGlobals())

it('saves a complete archive with verified opponent name differences and two finished games without moves', async () => {
  const kv = memoryKV(true)
  const result = await sync(kv)
  expect(result.partial).toBe('')
  expect(result.savedAt).toBeGreaterThan(0)
  expect(result.games).toHaveLength(5)
  expect(result.games.filter(g => g.error === 'No moves played')).toHaveLength(2)
  expect(result.games.filter(g => g.line)).toHaveLength(3)
  const reopened = await readAccount(kv, account)
  expect(reopened).toEqual(result)
  for (const recent of [true, false]) {
    for (const side of ['w', 'b'] as const) {
      const review = await reviewGames([{ account, games: reopened!.games, start: 0, end: Date.now() }], rep, side, recent, signal)
      expect(review.checked).toBe(side === 'w' ? 2 : 1)
      expect(review.skipped['No moves played']).toBe(2)
    }
  }
  expect(fetchArchive).toHaveBeenCalledTimes(2)
  expect((await sync(kv)).games).toEqual(result.games)
})

it.each(['recent', 'first'] as const)('uses the same checks in a %s search, including offline replay', async mode => {
  const kv = memoryKV(true)
  const query = { ...account, from: '2024-02-14', to: '2024-02-14' }
  for (const action of ['update', 'saved'] as const) {
    const result = await loadPublicGames(query, rep, 'w', signal, undefined, mode, undefined, { kv, action })
    expect(result).toMatchObject({ partial: '', received: 5, checked: 2 })
    expect(result.skipped).toEqual({ 'You played Black': 2, 'No moves played': 1 })
  }
  expect(fetchArchive).toHaveBeenCalledTimes(2)
})

it('checks raw fallback games with the correct provider and account, even after a cached parse', async () => {
  const g = sample(1)
  const raw = {
    id: g.url, time: when, white: g.white.username, black: g.black.username, error: '', pgn: g.pgn,
    chessCom: { uuid: g.uuid, fen: g.fen },
  }
  const source = { account, games: [raw], start: 0, end: Date.now() }
  expect((await reviewGames([source], rep, 'w', false, signal)).checked).toBe(1)
  for (const other of [{ ...account, provider: 'lichess' as const }, { ...account, username: 'Finch' }]) {
    const color = other.username === 'Finch' ? 'b' : 'w'
    const result = await reviewGames([{ ...source, account: other }], rep, color, false, signal)
    expect(result).toMatchObject({ checked: 0, skipped: { 'Conflicting player names': 1 } })
  }
  expect(fetchArchive).not.toHaveBeenCalled()
})

it('saves a first import with an unresolved conflict only as a partial history', async () => {
  const kv = memoryKV(true)
  games[0].uuid = sample(9).uuid
  const result = await sync(kv)
  expect(result.savedAt).toBeGreaterThan(0)
  expect(result.partial).toBe('Partial history. Chess.com returned 1 invalid game record (1 with conflicting player names). ' +
    'Valid games are saved. Update to retry.')
  expect(result.games.map(g => g.id)).not.toContain(games[0].url)
  expect(result.games).toHaveLength(4)
  expect(await readAccount(kv, account)).toEqual(result)
  // The month is fetched again and the conflict is still not saved.
  const again = await sync(kv)
  expect(fetchArchive).toHaveBeenCalledTimes(4)
  expect(again.partial).toBe(result.partial)
  expect(again.games).toEqual(result.games)
})

it.each([
  'wrong ID', 'wrong game type', 'other host', 'duplicate link', 'wrong account', 'wrong side',
  'same account twice', 'wrong final board', 'duplicate player', 'bad move', 'no proof',
  'empty unfinished', 'empty wrong board', 'empty wrong ID', 'empty missing result',
])('preserves the existing cache on an unverified update (%s)', async reason => {
  const kv = memoryKV(true)
  const good = sample(6)
  good.pgn = good.pgn.replace('Wren', 'Finch')
  games = [good]
  const previous = await sync(kv)
  const bad = sample(7, false, reason.startsWith('empty'))
  switch (reason) {
    case 'wrong ID':
    case 'empty wrong ID': bad.uuid = good.uuid; break
    case 'wrong game type': bad.pgn = bad.pgn.replace('/live/', '/daily/'); break
    case 'other host': bad.pgn = bad.pgn.replace('www.chess.com', 'example.org'); break
    case 'duplicate link': bad.pgn = '[Link "' + bad.url + '"]\n' + bad.pgn; break
    case 'wrong account': bad.pgn = bad.pgn.replace('Robin', 'Jay'); break
    case 'wrong side': bad.pgn = bad.pgn.replace('Robin', 'Jay').replace('Wren', 'Robin'); break
    case 'same account twice': bad.pgn = bad.pgn.replace('Wren', 'Robin'); break
    case 'wrong final board': bad.fen = START_FEN; break
    case 'duplicate player': bad.pgn = '[White "Robin"]\n' + bad.pgn; break
    case 'bad move': bad.pgn = bad.pgn.replace('2. c4', '2. Qz9'); break
    case 'no proof': bad.uuid = ''; break
    case 'empty unfinished': bad.pgn = bad.pgn.replaceAll('1-0', '*'); break
    case 'empty wrong board': bad.fen = good.fen; break
    case 'empty missing result': bad.pgn = bad.pgn.slice(0, -3); break
  }
  games.push(bad)
  await expect(sync(kv)).rejects.toThrow(/unchanged/)
  expect(await readAccount(kv, account)).toEqual(previous)
})

it('recognizes the exact numeric archive link and an uncapturable en passant square after a double push', async () => {
  const kv = memoryKV(true)
  const record = sample(11)
  const replaced = record.pgn.replace(record.uuid, '11')
  expect(record.fen.split(' ')[3]).toBe('-')
  games = [{ ...record, pgn: replaced, fen: record.fen.replace(' - ', ' c6 ') }]
  // The final move was c7-c6, not a double push. Do not ignore an arbitrary right.
  await expect(sync(kv)).rejects.toThrow(/invalid/)
  const valid = { ...record, pgn: replaced.replace('c6 1-0', 'c5 1-0'),
    fen: 'rnbqkbnr/pp2pppp/8/2pp4/2PP4/8/PP2PPPP/RNBQKBNR w KQkq c6 0 3' }
  games = [valid]
  const saved = await sync(kv)
  expect(saved.partial).toBe('')
  expect(saved.games[0].line?.moves.at(-1)).toBe('c7c5c5')
  games = [{ ...valid, pgn: valid.pgn.replace('/live/11', '/live/12') }]
  await expect(sync(kv)).rejects.toThrow(/unchanged/)
  expect(await readAccount(kv, account)).toEqual(saved)
})

it('does not reconcile a mismatched final position that dropped a legal en passant capture', async () => {
  const record = sample(12)
  games = [{ ...record, pgn: record.pgn.replace('1. d4 d5 2. c4 c6', '1.e4 e6 2.e5 d5'),
    fen: 'rnbqkbnr/ppp2ppp/4p3/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq - 0 3' }]
  await expect(sync(memoryKV(true))).rejects.toThrow(/invalid/)
})
