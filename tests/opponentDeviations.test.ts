// Opponent deviations in Review: detection, grouping, windows and Stockfish verdicts.
// Synthetic repertoires and games only.

import { Chess } from 'chess.js'
import { describe, expect, it } from 'vitest'
import type { PositionAnalysis, Target } from '../src/engine/analysis'
import type { Score } from '../src/engine/uci'
import { parsePgn } from '../src/pgn/parse'
import type { Color } from '../src/pgn/types'
import { createLineChecker, readGameLine, type CheckedGame } from '../src/practice/gameCheck'
import type { HistoryGame } from '../src/practice/gameHistory'
import {
  assessReply,
  countStatuses,
  defaultReplyWindow,
  evaluationPlan,
  episodeVerdict,
  gameStatus,
  groupDeviations,
  isDeviationRow,
  maxReplyWindow,
  MISTAKE_CP,
  replyWindow,
  scanCounts,
  scoreTier,
  type DeviationRow,
  type OpponentDeviation,
  type MoveVerdict,
  type ReplyMove,
} from '../src/practice/opponentDeviations'
import { createReview, type ReviewSource } from '../src/practice/reviewGames'
import { buildRepertoire, positionKey } from '../src/repertoire'

const start = Date.parse('2024-03-01T00:00:00Z')
const end = Date.parse('2024-04-01T00:00:00Z')
const signal = new AbortController().signal

function book(pgn: string) {
  const { games, warnings } = parsePgn(pgn)
  expect(warnings).toEqual([])
  return buildRepertoire(games)
}

async function scan(rep: ReturnType<typeof book>, color: Color, pgn: string) {
  const line = await readGameLine(pgn)
  expect(line).not.toBeNull()
  return createLineChecker(rep, color, false, true)(line!)
}

function only(scan: { deviation?: unknown }): OpponentDeviation {
  const d = scan.deviation as { kind: string; episodes?: OpponentDeviation[] }
  expect(d?.kind).toBe('opponent')
  expect(d.episodes).toHaveLength(1)
  return d.episodes![0]
}

function episodes(scan: { deviation?: unknown }): OpponentDeviation[] {
  const d = scan.deviation as { kind: string; episodes?: OpponentDeviation[] }
  expect(d?.kind).toBe('opponent')
  return d.episodes!
}

function game(id: string, moves: string, time: number, user: Color = 'w'): HistoryGame {
  const [white, black] = user === 'w' ? ['wren', 'pat'] : ['pat', 'wren']
  return { id, white, black, time, pgn: moves, error: '' }
}

async function review(rep: ReturnType<typeof book>, color: Color, games: HistoryGame[], abort = signal) {
  const source: ReviewSource = { account: { provider: 'lichess', username: 'Wren' }, games, start, end }
  return createReview(rep, color, false, undefined, true)([source], abort)
}

/** chess.js FEN before each ply, to check the stored counters. */
function fens(moves: string, fen?: string) {
  const chess = new Chess(fen)
  const out = [chess.fen()]
  for (const san of moves.split(' ')) {
    chess.move(san)
    out.push(chess.fen())
  }
  return out
}

describe('detection', () => {
  const white = book('1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 *\n\n1.e4 c5 2.Nf3 d6 3.d4 *')

  it('finds the opponent’s first departure for White and follows your next moves with exact positions', async () => {
    const moves = 'e4 e5 Nf3 d6 d4 exd4 Qxd4 Nc6 Qd1 Nf6 Nc3'
    const checked = await scan(white, 'w', moves)
    expect(checked.result.kind).toBe('opponent')
    const { episode, ply, before, key, played, replies, cut } = only(checked)
    const all = fens(moves)
    expect(ply).toBe(3)
    expect(before.key).toBe(positionKey(all[3]))
    expect(key).toBe(positionKey(all[4]))
    expect(played).toEqual({ san: 'd6', from: 'd7', to: 'd6', color: 'b', moveNo: 2 })
    expect(replies.map((r) => r.san)).toEqual(['d4', 'Qxd4', 'Qd1', 'Nc3'])
    expect(replies.map((r) => r.ply)).toEqual([4, 6, 8, 10])
    expect(replies.map((r) => r.moveNo)).toEqual([3, 4, 5, 6])
    expect(replies.map((r) => r.uci)).toEqual(['d2d4', 'd1d4', 'd4d1', 'b1c3'])
    // Half-move clock and move number match a full replay.
    expect(replies.map((r) => r.fen)).toEqual([all[4], all[6], all[8], all[10]])
    expect(replies.every((r) => !r.inBook)).toBe(true)
    expect(episode).toBe(0)
    expect(cut).toBe('ended')
  })

  it('treats the start position as prepared for Black, so a first move outside it counts', async () => {
    const black = book('1.e4 c5 2.Nf3 d6 *\n\n1.d4 Nf6 2.c4 e6 *')
    const deviation = only(await scan(black, 'b', 'c4 e5 Nc3 Nf6 g3 d5 cxd5 Nxd5'))
    expect(deviation.ply).toBe(0)
    expect(deviation.played).toMatchObject({ san: 'c4', color: 'w', moveNo: 1 })
    expect(deviation.replies.map((r) => [r.moveNo, r.san])).toEqual([[1, 'e5'], [2, 'Nf6'], [3, 'd5'], [4, 'Nxd5']])
    expect(deviation.replies[3].fen).toBe(fens('c4 e5 Nc3 Nf6 g3 d5 cxd5 Nxd5')[7])
  })

  it('uses the turn order of a repertoire that starts from a position with Black to move', async () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'
    const rep = book(`[SetUp "1"]\n[FEN "${fen}"]\n\n1...c5 2.Nf3 d6 *`)
    const line = `[SetUp "1"]\n[FEN "${fen}"]\n\n1...c5 2.c3 d5 3.exd5 Qxd5 4.d4 *`
    const deviation = only(await scan(rep, 'b', line))
    expect(deviation.ply).toBe(1)
    expect(deviation.played).toMatchObject({ san: 'c3', color: 'w', moveNo: 2 })
    const all = fens('c5 c3 d5 exd5 Qxd5 d4', fen)
    expect(deviation.fen).toBe(all[2])
    expect(deviation.replies.map((r) => [r.moveNo, r.san, r.fen])).toEqual([[2, 'd5', all[2]], [3, 'Qxd5', all[4]]])
  })

  it('never counts a game where you left prep first, even if it returns to your book later', async () => {
    const qgd = book('1.d4 d5 2.c4 e6 3.Nc3 Nf6 4.Bg5 *')
    // 1.c4 is not prepared. 2.d4 d5 transposes back, then 3…Be7 is not prepared either.
    const { result, deviation } = await scan(qgd, 'w', 'c4 e6 d4 d5 Nc3 Be7 Nf3')
    expect(result).toMatchObject({ kind: 'opponent', rejoined: true })
    expect(deviation).toEqual({ kind: 'own' })
    const own = await scan(qgd, 'w', 'd4 d5 c4 e6 Nf3 c5 e3')
    expect(own.deviation).toEqual({ kind: 'own' })
  })

  it('separates a line that ended from an opponent deviation', async () => {
    const short = book('1.e4 e5 2.Nf3 *')
    expect((await scan(short, 'w', 'e4 e5 Nf3 Nc6 Bc4')).deviation).toEqual({ kind: 'end' })
    expect((await scan(short, 'w', 'e4 e5 Nf3')).deviation).toEqual({ kind: 'covered' })
    expect((await scan(short, 'w', 'd4 d5')).deviation).toEqual({ kind: 'own' })
    expect((await scan(book('1.e4 e5 *'), 'b', 'd4 d5')).deviation?.kind).toBe('opponent')
  })

  it('treats a different move order into a prepared position as a transposition', async () => {
    const rep = book('1.Nf3 d5 2.d4 Nf6 3.c4 *\n\n1.Nf3 Nf6 2.d4 e6 3.c4 *')
    // 2…d5 is not prepared after 1.Nf3 Nf6 2.d4, but reaches 1.Nf3 d5 2.d4 Nf6.
    expect((await scan(rep, 'w', 'Nf3 Nf6 d4 d5 c4')).deviation).toEqual({ kind: 'covered' })
    expect((await scan(rep, 'w', 'Nf3 Nf6 d4 d5 Bf4 e6')).deviation).toEqual({ kind: 'own' })
  })

  it('keeps checking your moves after the game returns to your prep by transposition', async () => {
    const rep = book('1.d4 d5 2.c4 e6 3.Nc3 Nf6 4.Bg5 Be7 5.e3 *')
    // 1…Nf6 leaves the book; 3…d5 transposes back; 5…O-O comes after your line ends.
    const deviation = only(await scan(rep, 'w', 'd4 Nf6 c4 e6 Nc3 d5 Bg5 Be7 e3 O-O Nf3'))
    expect(deviation.replies.map((r) => [r.san, r.inBook])).toEqual([
      ['c4', false], ['Nc3', false], ['Bg5', true], ['e3', true], ['Nf3', false],
    ])
    expect(deviation.cut).toBe('ended')
    const judge = () => ({ status: 'pending' as const, mistake: false as const })
    // The default three moves include the move after the return to your book.
    expect(episodeVerdict(deviation, 3, judge)).toMatchObject({ stop: 'window' })
    expect(episodeVerdict(deviation, 3, judge).replies.map((r) => r.reply.san)).toEqual(['c4', 'Nc3', 'Bg5'])
    expect(episodeVerdict(deviation, 6, judge)).toMatchObject({ stop: 'ended' })
  })

  it('gives each of your moves to the latest deviation when deviations overlap', async () => {
    const rep = book('1.d4 d5 2.c4 e6 3.Nc3 Nf6 4.Bg5 Be7 5.e3 O-O *')
    // 1…Nf6 is a surprise, 3…d5 returns to your book, 4…h6 is a second surprise.
    const [first, second] = episodes(await scan(rep, 'w', 'd4 Nf6 c4 e6 Nc3 d5 Bg5 h6 Bh4 Be7 e3 O-O Nf3'))
    expect([first.episode, first.played.san, second.episode, second.played.san]).toEqual([0, 'Nf6', 1, 'h6'])
    expect(first.replies.map((r) => r.san)).toEqual(['c4', 'Nc3', 'Bg5'])
    expect(first.cut).toBe('next')
    expect(second.replies.map((r) => r.san)).toEqual(['Bh4', 'e3', 'Nf3'])
    expect(second.cut).toBe('ended')
    const judge = () => ({ status: 'pending' as const, mistake: false as const })
    for (let window = 1; window <= maxReplyWindow; window++) {
      const plies = [first, second].flatMap((d) => episodeVerdict(d, window, judge).replies.map((r) => r.reply.ply))
      expect(new Set(plies).size).toBe(plies.length)
    }
    expect(episodeVerdict(first, 3, judge).stop).toBe('window')
    expect(episodeVerdict(first, 5, judge)).toMatchObject({ stop: 'next' })
    expect(episodeVerdict(second, 5, judge)).toMatchObject({ stop: 'ended' })
  })

  it('does not open a second deviation for a repeat, and nothing new after you leave your repertoire', async () => {
    const rep = book('1.e4 e5 2.Nf3 Nc6 3.Bb5 *')
    // 2…Nf6, both knights go home (back in your book), then 2…Nf6 again: one deviation.
    const repeat = only(await scan(rep, 'w', 'e4 e5 Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Nc3'))
    expect(repeat.replies.map((r) => [r.san, r.inBook])).toEqual([['Ng1', false], ['Nf3', true], ['Nc3', false]])
    // A different move from the same prepared position later is a new deviation.
    const [a, b] = episodes(await scan(rep, 'w', 'e4 e5 Nf3 Nf6 Ng1 Ng8 Nf3 d6 Bc4'))
    expect([a.replies.map((r) => r.san), a.cut, b.played.san, b.replies.map((r) => r.san)])
      .toEqual([['Ng1', 'Nf3'], 'next', 'd6', ['Bc4']])
    // 4.Bc4 leaves your book (back at 1.e4 e5): 6…d6 later is not counted, but your
    // moves stay in the first deviation's window.
    const closed = only(await scan(rep, 'w', 'e4 e5 Nf3 Nf6 Ng1 Ng8 Bc4 Nc6 Bf1 Nb8 Nf3 d6 d4'))
    expect(closed.replies.map((r) => r.san)).toEqual(['Ng1', 'Bc4', 'Bf1', 'Nf3', 'd4'])
  })

  it('stores at most ten of your replies and slices the chosen window from them', async () => {
    const moves = 'e4 e5 Nf3 d6 d4 Nf6 Nc3 Nbd7 Bc4 Be7 O-O O-O Re1 c6 a4 b6 h3 Bb7 Be3 Qc7 Qd2 Rfe8 Rad1 Rad8 Bf1 Bf8 b3 h6'
    const deviation = only(await scan(white, 'w', moves))
    const { replies } = deviation
    expect(replies).toHaveLength(maxReplyWindow)
    expect(replies.at(-1)!.san).toBe('Rad1')
    expect(deviation.cut).toBeNull()
    const judge = () => ({ status: 'pending' as const, mistake: false as const })
    expect(episodeVerdict(deviation, 1, judge).replies.map((r) => r.reply.san)).toEqual(['d4'])
    expect(episodeVerdict(deviation, 3, judge)).toMatchObject({ stop: 'window', status: 'pending' })
    expect(episodeVerdict(deviation, 10, judge).replies).toHaveLength(10)
    // Out-of-range windows use the documented default.
    expect(episodeVerdict(deviation, 11, judge).replies).toHaveLength(defaultReplyWindow)
    expect([replyWindow(0), replyWindow(1), replyWindow(10), replyWindow(2.5), replyWindow(NaN)]).toEqual([2, 1, 10, 2, 2])
  })

  it('ends the window with the game and reports games with no reply', async () => {
    const one = only(await scan(white, 'w', 'e4 e5 Nf3 d6 d4'))
    const none = only(await scan(white, 'w', 'e4 e5 Nf3 d6'))
    const judge = () => ({ status: 'pending' as const, mistake: false as const })
    expect(episodeVerdict(one, 3, judge)).toMatchObject({ stop: 'ended', status: 'pending' })
    expect(episodeVerdict(none, 3, judge)).toMatchObject({ stop: 'ended', status: 'none', replies: [] })
  })
})

describe('saved games', () => {
  const rep = book('1.d4 d5 2.c4 e6 3.Nc3 Nf6 4.Bg5 *\n\n1.d4 d5 2.c4 c6 3.Nc3 Nf6 4.Nf3 *')

  it('groups transposed deviations by position and counts each game once', async () => {
    const games = [
      game('a', 'd4 d5 c4 e6 Nc3 c6 e4 dxe4 Nxe4 Bb4+', start + 5000),
      game('b', 'd4 d5 c4 c6 Nc3 e6 Nf3 Nf6 e3', start + 4000),
      game('c', 'd4 d5 c4 c6 Nc3 e6 Nf3 dxc4 a4', start + 3000),
      game('c', 'd4 d5 c4 c6 Nc3 e6 Nf3 dxc4 a4', start + 3000), // duplicate ID
      game('d', 'd4 d5 c4 e6 Nc3 Be7 Nf3', start + 2000),
      game('e', 'd4 d5 Bf4 Nf6 e3', start + 1000), // you left prep first
      game('f', 'd4 d5 c4 e6 Nc3 Nf6 Bg5', start + 500), // stayed in prep
      game('late', 'd4 d5 c4 e6 Nc3 c6 e4', end + 1),
    ]
    const result = await review(rep, 'w', games)
    expect(result.skipped).toEqual({ 'Duplicate games': 1 })
    expect(scanCounts(result.rows)).toEqual({ games: 6, opponent: 4, episodes: 4, own: 1, end: 0, covered: 1, unrelated: 0 })
    const groups = groupDeviations(result.rows)
    expect(groups.map((g) => g.episodes.length)).toEqual([3, 1])
    const [semi, other] = groups
    expect(semi.episodes.map((e) => e.row.sourceId)).toEqual(['lichess:a', 'lichess:b', 'lichess:c'])
    expect(semi.entries.map((e) => [e.value.played.san, e.count])).toEqual([['e6', 2], ['c6', 1]])
    expect(semi.paths.map((p) => [p.value.map((m) => m.san).join(' '), p.count])).toEqual([
      ['d4 d5 c4 c6 Nc3 e6', 2], ['d4 d5 c4 e6 Nc3 c6', 1],
    ])
    expect(semi.replies.map((r) => [r.value.san, r.count])).toEqual([['Nf3', 2], ['e4', 1]])
    expect(other.episodes[0].deviation.played.san).toBe('Be7')
    // The same rows passed twice still count once.
    expect(groupDeviations([...result.rows, ...result.rows]).map((g) => g.episodes.length)).toEqual([3, 1])
    expect(scanCounts([...result.rows, ...result.rows])).toEqual(scanCounts(result.rows))
  })

  it('counts repeated games separately but analyses each position once', async () => {
    const games = [1, 2, 3].map((i) => game('r' + i, 'd4 d5 c4 e6 Nc3 Be7 Bf4 Nf6 e3', start + i))
    const groups = groupDeviations((await review(rep, 'w', games)).rows)
    expect(groups).toHaveLength(1)
    expect(groups[0].episodes).toHaveLength(3)
    const plan = evaluationPlan(groups, 3)
    expect(plan.targets.map((t) => t.moves)).toEqual([['c1f4'], ['e2e3']])
  })

  it('handles your games as Black and as White in separate comparisons', async () => {
    const black = book('1.e4 c5 2.Nf3 d6 3.d4 cxd4 *')
    const games = [
      game('w1', 'e4 c5 c3 d5 exd5 Qxd5', start + 2, 'b'),
      game('w2', 'e4 e5 Nf3 Nc6', start + 1, 'w'),
    ]
    const result = await review(black, 'b', games)
    expect(result.skipped).toEqual({ 'You played White': 1 })
    const groups = groupDeviations(result.rows)
    expect(groups).toHaveLength(1)
    expect(groups[0].episodes[0].deviation.replies.map((r) => r.san)).toEqual(['d5', 'Qxd5'])
  })

  it('keeps the flag off unless asked, and stops on cancellation', async () => {
    const plain = await createReview(rep, 'w', false)([{
      account: { provider: 'lichess', username: 'Wren' }, games: [game('x', 'd4 d5 c4 e6 Nc3 c6', start)], start, end,
    }], signal)
    expect(plain.rows[0].deviation).toBeUndefined()
    const controller = new AbortController()
    controller.abort()
    await expect(review(rep, 'w', [game('x', 'd4 d5', start)], controller.signal)).rejects.toThrow()
  })
})

// ---- Stockfish verdicts --------------------------------------------------------------

const fen = 'rnbqkbnr/ppp2ppp/3p4/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3'
const reply = (uci: string, at = fen): ReplyMove => ({ ply: 4, fen: at, uci, san: uci, moveNo: 3, inBook: false })

function analysed(moves: Record<string, Score>, best: { uci: string; score: Score } | null, done = true): PositionAnalysis {
  return {
    fen, turn: 'w', movesDone: done, bestDone: done,
    moves: new Map(Object.entries(moves).map(([uci, score]) => [uci, { uci, score, depth: 18 }])),
    best: best && { ...best, san: best.uci, depth: 18 },
  }
}

describe('verdicts', () => {
  const target: Target = { fen, moves: ['d2d4', 'f1c4'] }

  it('measures loss from your side, for both colors', () => {
    const result = analysed({ d2d4: { cp: 40 }, f1c4: { cp: -80 } }, { uci: 'd2d4', score: { cp: 40 } })
    expect(assessReply(reply('d2d4'), target, result, 'w')).toMatchObject({ status: 'scored', loss: 0, mistake: false })
    expect(assessReply(reply('f1c4'), target, result, 'w')).toMatchObject({
      status: 'scored', loss: 120, mistake: true, played: { cp: -80 }, best: { score: { cp: 40 } },
    })
    // Scores are stored from White's side. For Black, lower is better.
    const forBlack = analysed({ d2d4: { cp: -50 }, f1c4: { cp: 80 } }, { uci: 'd2d4', score: { cp: -50 } })
    expect(assessReply(reply('f1c4'), target, forBlack, 'b')).toMatchObject({ loss: 130, mistake: true, played: { cp: -80 } })
    // The best move searched separately can score a little lower than your move: never a negative loss.
    const noisy = analysed({ d2d4: { cp: 10 }, f1c4: { cp: 30 } }, { uci: 'd2d4', score: { cp: 22 } })
    expect(assessReply(reply('f1c4'), target, noisy, 'w')).toMatchObject({ loss: 0, mistake: false })
  })

  it('flags only losses of more than one pawn', () => {
    const at = (cp: number) => analysed({ d2d4: { cp: 30 }, f1c4: { cp: 30 - cp } }, { uci: 'd2d4', score: { cp: 30 } })
    expect(MISTAKE_CP).toBe(100)
    expect(assessReply(reply('f1c4'), target, at(100), 'w')).toMatchObject({ loss: 100, mistake: false })
    expect(assessReply(reply('f1c4'), target, at(101), 'w')).toMatchObject({ loss: 101, mistake: true })
  })

  it('compares full centipawn scores without a cap, for both colors', () => {
    // +12 to +10 pawns is a real two-pawn loss.
    const big = analysed({ d2d4: { cp: 1200 }, f1c4: { cp: 1000 } }, { uci: 'd2d4', score: { cp: 1200 } })
    expect(assessReply(reply('f1c4'), target, big, 'w')).toMatchObject({ loss: 200, mate: null, mistake: true, played: { cp: 1000 } })
    // The same for Black: White-view −12 to −10.
    const bigBlack = analysed({ d2d4: { cp: -1200 }, f1c4: { cp: -1000 } }, { uci: 'd2d4', score: { cp: -1200 } })
    expect(assessReply(reply('f1c4'), target, bigBlack, 'b')).toMatchObject({ loss: 200, mistake: true, played: { cp: 1000 }, best: { score: { cp: 1200 } } })
    // Extreme scores (tablebase-range values) keep their full difference.
    const extreme = analysed({ d2d4: { cp: 20000 }, f1c4: { cp: 19950 } }, { uci: 'd2d4', score: { cp: 20000 } })
    expect(assessReply(reply('f1c4'), target, extreme, 'w')).toMatchObject({ loss: 50, mistake: false })
    const collapse = analysed({ d2d4: { cp: 25000 }, f1c4: { cp: -25000 } }, { uci: 'd2d4', score: { cp: 25000 } })
    expect(assessReply(reply('f1c4'), target, collapse, 'w')).toMatchObject({ loss: 50000, mistake: true })
    expect(assessReply(reply('f1c4'), target, collapse, 'b')).toMatchObject({ loss: 0, mistake: false, played: { cp: 25000 } })
    // Deep in a lost position, a further two pawns down still counts; 0.99 pawns doesn't.
    const lost = analysed({ d2d4: { cp: -1500 }, f1c4: { cp: -1700 }, g1f3: { cp: -1599 } }, { uci: 'd2d4', score: { cp: -1500 } })
    const all: Target = { fen, moves: ['d2d4', 'f1c4', 'g1f3'] }
    expect(assessReply(reply('f1c4'), all, lost, 'w')).toMatchObject({ loss: 200, mistake: true })
    expect(assessReply(reply('g1f3'), all, lost, 'w')).toMatchObject({ loss: 99, mistake: false })
  })

  it('orders mates explicitly and never shows a mate as a pawn loss', () => {
    expect([scoreTier({ mate: 3 }), scoreTier({ cp: 99999 }), scoreTier({ cp: -99999 }), scoreTier({ mate: -1 }), scoreTier({ mate: 0 })])
      .toEqual([2, 1, 1, 0, null])
    // [best, yours] from White's side, then the expected change for White and for Black.
    const cases: [Score, Score, string, boolean, string, boolean][] = [
      [{ mate: 2 }, { mate: 6 }, 'keeps mate', false, 'mated anyway', false],
      [{ mate: 3 }, { cp: 30000 }, 'misses mate', true, 'escapes mate', false],
      [{ mate: 3 }, { mate: -4 }, 'allows mate', true, 'escapes mate', false],
      [{ cp: 30000 }, { mate: 5 }, 'finds mate', false, 'allows mate', true],
      [{ cp: -30000 }, { mate: -5 }, 'allows mate', true, 'finds mate', false],
      [{ mate: -2 }, { mate: -1 }, 'mated anyway', false, 'keeps mate', false],
      [{ mate: -2 }, { cp: -30000 }, 'escapes mate', false, 'misses mate', true],
      [{ mate: -2 }, { mate: 9 }, 'escapes mate', false, 'allows mate', true],
    ]
    for (const [best, played, white, whiteMistake, black, blackMistake] of cases) {
      const result = analysed({ d2d4: best, f1c4: played }, { uci: 'd2d4', score: best })
      expect(assessReply(reply('f1c4'), target, result, 'w')).toMatchObject({ status: 'scored', loss: null, mate: white, mistake: whiteMistake })
      // Black's best is the same move, seen from the other side.
      const forBlack = analysed({ d2d4: best, f1c4: played }, { uci: 'd2d4', score: best })
      expect(assessReply(reply('f1c4'), target, forBlack, 'b')).toMatchObject({ status: 'scored', loss: null, mate: black, mistake: blackMistake })
    }
    // Your scores are reported from your side.
    const mates = analysed({ d2d4: { mate: -2 }, f1c4: { cp: -300 } }, { uci: 'd2d4', score: { mate: -2 } })
    expect(assessReply(reply('f1c4'), target, mates, 'b')).toMatchObject({ played: { cp: 300 }, best: { score: { mate: 2 } }, mate: 'misses mate' })
    // Playing Stockfish's best move is never a mistake, even when its two searches disagree.
    const same = analysed({ d2d4: { cp: 700 } }, { uci: 'd2d4', score: { mate: 4 } })
    expect(assessReply(reply('d2d4'), target, same, 'w')).toMatchObject({ loss: 0, mate: null, mistake: false })
  })

  it('never invents a score', () => {
    const half = analysed({ d2d4: { cp: 40 } }, { uci: 'd2d4', score: { cp: 40 } }, false)
    expect(assessReply(reply('d2d4'), target, half, 'w').status).toBe('pending')
    expect(assessReply(reply('d2d4'), target, undefined, 'w').status).toBe('pending')
    expect(assessReply(reply('d2d4'), undefined, half, 'w').status).toBe('pending')
    expect(assessReply(reply('e2e3'), target, analysed({}, null), 'w').status).toBe('pending')
    expect(assessReply(reply('f1c4'), target, analysed({ d2d4: { cp: 40 } }, { uci: 'd2d4', score: { cp: 40 } }), 'w').status)
      .toBe('unavailable')
    expect(assessReply(reply('d2d4'), target, analysed({ d2d4: { cp: 40 } }, null), 'w').status).toBe('unavailable')
    expect(assessReply(reply('d2d4'), target, analysed({ d2d4: { mate: 0 } }, { uci: 'd2d4', score: { mate: 0 } }), 'w').status)
      .toBe('unavailable')
    // A mate 0 or non-finite score for either move can't be compared.
    for (const bad of [{ mate: 0 }, { cp: Number.NaN }, { cp: Number.POSITIVE_INFINITY }, { mate: Number.NaN }] as Score[]) {
      const played = analysed({ d2d4: { cp: 40 }, f1c4: bad }, { uci: 'd2d4', score: { cp: 40 } })
      const best = analysed({ d2d4: bad, f1c4: { cp: 40 } }, { uci: 'd2d4', score: bad })
      for (const color of ['w', 'b'] as const) {
        expect(assessReply(reply('f1c4'), target, played, color)).toEqual({ status: 'unavailable', mistake: false })
        expect(assessReply(reply('f1c4'), target, best, color)).toEqual({ status: 'unavailable', mistake: false })
      }
    }
  })

  it('summarises a game from its window, pending moves included', async () => {
    const rep = book('1.e4 e5 2.Nf3 Nc6 *')
    const dev = only(await scan(rep, 'w', 'e4 e5 Nf3 d6 d4 Nf6 Nc3 Bg4 Bb5+'))
    const scored = (loss: number) => ({
      status: 'scored' as const, loss, mate: null, mistake: loss > MISTAKE_CP, played: { cp: 0 }, depth: 18,
      best: { uci: 'x', san: 'x', score: { cp: loss } },
    })
    const verdicts = (list: MoveVerdict[]) => episodeVerdict(dev, 3, (r) => list[dev.replies.indexOf(r)])
    const pending: MoveVerdict = { status: 'pending', mistake: false }
    const unavailable: MoveVerdict = { status: 'unavailable', mistake: false }
    expect(verdicts([scored(0), scored(20), scored(150)])).toMatchObject({ status: 'mistake', first: 2 })
    expect(verdicts([pending, scored(300), pending])).toMatchObject({ status: 'mistake', first: 1 })
    expect(verdicts([scored(0), pending, scored(10)])).toMatchObject({ status: 'pending', first: -1 })
    expect(episodeVerdict(dev, 3, (r) => (r === dev.replies[1] ? unavailable : scored(0))).status).toBe('unscored')
    expect(verdicts([scored(0), scored(100), scored(0)]).status).toBe('clean')
    expect(countStatuses([verdicts([scored(0), scored(0), scored(0)]), verdicts([scored(200), pending, pending])]))
      .toEqual({ mistake: 1, clean: 1, pending: 0, unscored: 0, none: 0 })
    // A game counts once, with its most serious status across its deviations.
    expect(gameStatus([verdicts([scored(0), scored(0), scored(0)]), verdicts([scored(200), pending, pending])])).toBe('mistake')
    expect(gameStatus([verdicts([scored(0), scored(0), scored(0)]), verdicts([pending, pending, pending])])).toBe('pending')
    expect(gameStatus([])).toBe('none')
  })

  it('analyses the selected position first and merges positions reached with different clocks', async () => {
    const rep = book('1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 *')
    const rows: CheckedGame[] = []
    let n = 0
    // The same position after 3…Nc6 (two non-pawn moves since d6) and after 3…d6.
    for (const moves of ['e4 e5 Nf3 d6 Bc4 Nc6 c3', 'e4 e5 Nf3 Nc6 Bc4 d6 d4', 'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3']) {
      const line = (await readGameLine(moves))!
      const checked = createLineChecker(rep, 'w', false, true)(line)
      rows.push({ number: ++n, sourceId: 'x:' + n, time: start - n, white: 'w', black: 'b', date: '', error: '', ...checked })
    }
    expect(rows.every(isDeviationRow)).toBe(true)
    const [a, b] = rows as DeviationRow[]
    const later = a.deviation.episodes[0].replies[1]
    const first = b.deviation.episodes[0].replies[0]
    expect(positionKey(later.fen)).toBe(positionKey(first.fen))
    expect(later.fen).not.toBe(first.fen)
    const groups = groupDeviations(rows)
    expect(groups.map((g) => g.episodes.length)).toEqual([1, 1, 1])
    const plan = evaluationPlan(groups, 3)
    expect(plan.targetOf(later)).toBe(plan.targetOf(first))
    expect(plan.targetOf(first)!.moves).toEqual(['c2c3', 'd2d4'])
    expect(plan.targets.filter((t) => t === plan.targetOf(first))).toHaveLength(1)
    const third = groups.find((g) => g.episodes[0].row === rows[2])!
    expect(evaluationPlan(groups, 3, third.key).targets[0].moves).toEqual(['f3e5'])
    expect(evaluationPlan(groups, 1).targets).toHaveLength(3)
    for (const row of rows as DeviationRow[]) {
      for (const r of row.deviation.episodes[0].replies) expect(plan.targetOf(r)?.moves).toContain(r.uci)
    }
  })
})
