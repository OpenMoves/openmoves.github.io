// Opponent deviations: positions where your opponent left your repertoire while your own
// line still had prepared replies, and how your next few moves went.
//
// Detection walks each saved game by position, like the rest of Review:
//  - a move that reaches another prepared position is a transposition, not a deviation;
//  - if you leave your repertoire first, the game is not an opponent deviation, even if it
//    later returns to your book. After you leave it, no new deviation starts in that game;
//  - a game can have several deviations (episodes), for example after a return to your
//    book, but at most one per position reached: repeating a deviation is not a new one;
//  - an episode's window holds your next moves after the surprise (your moves, not plies).
//    It runs through returns to your book and transpositions until the window is full or
//    the game ends.
//  - each of your moves belongs to at most one episode: the latest deviation before it. A
//    later deviation in the same game takes over the moves after it, so nothing is counted twice.
//
// Evaluation never invents a score. Stockfish's result for a position is used only after
// its searches finished at the scoring depth: its best move first, then your move when that
// differs (see analysis.ts). Scores are taken from your side, and
// centipawn scores are compared in full, without a cap: a move is a significant mistake when
// it scores more than one pawn (100 centipawns) below Stockfish's best move there.
//
// A forced mate has no centipawn value, so it is never turned into one. Scores are ordered
//   forced mate for you  >  any centipawn score  >  forced mate against you
// and a move that drops to a lower tier is a significant mistake, with no pawn loss shown:
//   best mate for you,  yours a centipawn score      -> missed mate (mistake)
//   best mate for you or a centipawn score, yours mate against you -> allows mate (mistake)
// Within a tier of mates there is nothing to measure in pawns, so it is not a mistake:
//   both mate for you -> keeps mate; both mate against you -> mated anyway.
// When your move scores in a higher tier than Stockfish's best (the two searches disagree),
// it is not a mistake either: finds mate, escapes mate.

import type { PositionAnalysis, Target } from '../engine/analysis'
import { toWhite, type Score } from '../engine/uci'
import type { Color } from '../pgn/types'
import { positionKey, preparedReplies, uciOf, type LineMove, type PNode } from '../repertoire'
import type { CheckedGame, PlayedMove } from './gameCheck'

export const defaultReplyWindow = 2
export const maxReplyWindow = 10

/** How many of your own moves after the opponent's deviation to check (1–10, default 2). */
export function replyWindow(value: number): number {
  return Number.isInteger(value) && value >= 1 && value <= maxReplyWindow ? value : defaultReplyWindow
}

/** A move must lose more than this (centipawns, your side) to count as a significant mistake. */
export const MISTAKE_CP = 100

/**
 * Stockfish's depth for scoring your moves, apart from the depth chosen for Evaluation. Opening
 * positions are scored much faster at 12 than at 18 and mostly get the same verdict.
 */
export const SCORE_DEPTHS = [10, 12, 14, 18] as const
export const defaultScoreDepth = 12

export function scoreDepth(value: number): number {
  return (SCORE_DEPTHS as readonly number[]).includes(value) ? value : defaultScoreDepth
}

export interface ReplyMove {
  /** Index of the move in the game. */
  ply: number
  /** Position before your move. Move counters come from the game. */
  fen: string
  uci: string
  san: string
  moveNo: number
  /** The game was back in your repertoire before this move. */
  inBook: boolean
}

export interface OpponentDeviation {
  /** 0 for the first deviation in the game, 1 for the next, … */
  episode: number
  /** Index in the game of the opponent's move that left your repertoire. */
  ply: number
  /** The last prepared position, where the opponent moved. */
  before: PNode
  /** Position after the opponent's move. Groups transpositions. */
  key: string
  fen: string
  played: PlayedMove
  /** Your moves that belong to this deviation, up to the largest window. */
  replies: ReplyMove[]
  /** Why there are fewer than the largest window: the game ended, or a later deviation
   * took over your next moves. Null when the largest window is full. */
  cut: 'ended' | 'next' | null
}

export type ScanKind = 'own' | 'end' | 'covered' | 'unrelated'
export type DeviationScan = { kind: 'opponent'; episodes: OpponentDeviation[] } | { kind: ScanKind }

/** Every opponent deviation in one game, seen from your side, with your moves after each. `positions`: before each move, and the last one. */
export function scanDeviation(
  positions: readonly string[], moves: readonly LineMove[], book: ReadonlyMap<string, PNode>, color: Color,
): DeviationScan {
  /** Half-moves since the last capture or pawn move. Unknown before a FEN start: 0. */
  let halfmoves = 0
  let first: 'own' | 'end' | null = null
  let entered = false
  // After you leave your repertoire, later surprises are not counted.
  let closed = false
  const episodes: OpponentDeviation[] = []
  const opened = new Set<string>()
  let current: OpponentDeviation | null = null
  for (const [ply, move] of moves.entries()) {
    const { san, color: turn, moveNo } = move
    const position = book.get(positions[ply])
    if (turn === color && current && current.replies.length < maxReplyWindow) {
      current.replies.push({
        ply, fen: `${positions[ply]} ${halfmoves} ${moveNo}`, uci: uciOf(move)!, san, moveNo, inBook: !!position,
      })
    }
    halfmoves = /^[a-h]|x/.test(san) ? 0 : halfmoves + 1
    if (position) {
      entered = true
      const after = positions[ply + 1]
      const prepared = preparedReplies(position)
      // Either a prepared move or a different move order into prepared territory.
      if (!book.has(after) && !prepared.some((m) => m.san === san)) {
        if (!prepared.length) first ??= 'end'
        else if (turn === color) {
          first ??= 'own'
          closed = true
        } else if (!closed && !opened.has(after)) {
          opened.add(after)
          if (current && current.replies.length < maxReplyWindow) current.cut = 'next'
          const { fen: _, ...played } = move
          current = {
            episode: episodes.length, ply, before: position, key: after,
            fen: `${after} ${halfmoves} ${turn === 'b' ? moveNo + 1 : moveNo}`,
            played, replies: [], cut: 'ended',
          }
          episodes.push(current)
        }
      }
    }
  }
  for (const episode of episodes) if (episode.replies.length >= maxReplyWindow) episode.cut = null
  if (episodes.length) return { kind: 'opponent', episodes }
  return { kind: first ?? (entered ? 'covered' : 'unrelated') }
}

// ---- grouping ----------------------------------------------------------------------------

export type DeviationRow = CheckedGame & { deviation: { kind: 'opponent'; episodes: OpponentDeviation[] } }

export function isDeviationRow(row: CheckedGame): row is DeviationRow {
  return row.deviation?.kind === 'opponent'
}

export interface Episode {
  row: DeviationRow
  deviation: OpponentDeviation
}

export interface DeviationGroup {
  /** Position after the opponent's move. */
  key: string
  /** Newest game first. A game has at most one deviation per position, so one per game. */
  episodes: Episode[]
}

/** One game, however often it was loaded. */
export const gameId = (row: CheckedGame) => row.sourceId ?? 'game ' + row.number

/** Each game once. */
function distinct(rows: readonly CheckedGame[]) {
  const seen = new Set<string>()
  return rows.filter((row) => !seen.has(gameId(row)) && seen.add(gameId(row)))
}

/** One group per position after the deviation. Each game counts once per position. */
export function groupDeviations(rows: readonly CheckedGame[]): DeviationGroup[] {
  const groups = new Map<string, Episode[]>()
  for (const row of distinct(rows).filter(isDeviationRow)) {
    for (const deviation of row.deviation.episodes) {
      const episodes = groups.get(deviation.key)
      if (episodes) episodes.push({ row, deviation })
      else groups.set(deviation.key, [{ row, deviation }])
    }
  }
  return [...groups].map(([key, episodes]) => {
    episodes.sort((a, b) => time(b.row) - time(a.row))
    return { key, episodes }
  }).sort((a, b) => b.episodes.length - a.episodes.length || time(b.episodes[0].row) - time(a.episodes[0].row) ||
    (a.key < b.key ? -1 : 1))
}

export type ScanCounts = Record<'games' | 'opponent' | 'episodes' | ScanKind, number>

/** What happened in every checked game, so excluded games stay visible. */
export function scanCounts(rows: readonly CheckedGame[]): ScanCounts {
  const counts: ScanCounts = { games: 0, opponent: 0, episodes: 0, own: 0, end: 0, covered: 0, unrelated: 0 }
  for (const { deviation } of distinct(rows)) {
    if (!deviation) continue
    counts.games++
    counts[deviation.kind]++
    if (deviation.kind === 'opponent') counts.episodes += deviation.episodes.length
  }
  return counts
}

// ---- evaluation ------------------------------------------------------------------------

export interface EvaluationPlan {
  /** Positions to analyse in this window, most urgent first. One per position. */
  targets: Target[]
  /** The analysis target for a reply's position. */
  targetOf(reply: ReplyMove): Target | undefined
}

/**
 * One target per position, with every move you played there in any stored reply, so changing
 * the window never invalidates an earlier evaluation. Positions reached in more games come
 * first; `first` (a position before your move, without move counters) comes before them all.
 * `depth` scores at that depth (see analysis.ts).
 */
export function evaluationPlan(groups: readonly DeviationGroup[], window: number, first?: string, depth?: number): EvaluationPlan {
  const targets = new Map<string, Target>()
  // Games that reach each position in this window, in the order they are first seen.
  const reached = new Map<string, number>()
  for (const group of groups) {
    for (const { deviation } of group.episodes) {
      for (const [i, { fen, uci }] of deviation.replies.entries()) {
        const key = positionKey(fen)
        const target = targets.get(key)
        if (!target) targets.set(key, { fen, moves: [uci], depth })
        else if (!target.moves.includes(uci)) target.moves.push(uci)
        if (i < window) reached.set(key, (reached.get(key) ?? 0) + 1)
      }
    }
  }
  for (const { moves } of targets.values()) moves.sort()
  const order = [...reached].sort(([a, gamesA], [b, gamesB]) => Number(b === first) - Number(a === first) || gamesB - gamesA)
  return { targets: order.map(([key]) => targets.get(key)!), targetOf: (reply) => targets.get(positionKey(reply.fen)) }
}

/** How your move compares with Stockfish's best when either is a forced mate. */
export type MateChange = 'keeps mate' | 'misses mate' | 'allows mate' | 'mated anyway' | 'finds mate' | 'escapes mate'

export type MoveVerdict =
  | { status: 'pending' | 'unavailable'; mistake: false }
  | {
      status: 'scored'
      /** Centipawns below Stockfish's best move, from your side, uncapped. Null when either
       * score is a forced mate: that is not measured in pawns. */
      loss: number | null
      /** Set when either score is a forced mate and your move isn't Stockfish's best. */
      mate: MateChange | null
      mistake: boolean
      /** Your side. */
      played: Score
      best: { uci: string; san: string; score: Score }
      depth: number
    }

const PENDING: MoveVerdict = { status: 'pending', mistake: false }
const UNAVAILABLE: MoveVerdict = { status: 'unavailable', mistake: false }

/** 2: forced mate for you, 1: centipawn score, 0: forced mate against you. Null: unusable
 * (mate 0 means no legal moves, which a scored move can't have). */
export function scoreTier(own: Score): 0 | 1 | 2 | null {
  if (own.mate !== undefined) return own.mate === 0 || !Number.isFinite(own.mate) ? null : own.mate > 0 ? 2 : 0
  return Number.isFinite(own.cp) ? 1 : null
}

const MATE_CHANGE: Record<string, MateChange> = {
  '2>2': 'keeps mate', '2>1': 'misses mate', '2>0': 'allows mate',
  '1>2': 'finds mate', '1>0': 'allows mate',
  '0>0': 'mated anyway', '0>1': 'escapes mate', '0>2': 'escapes mate',
}

/** Your move against Stockfish's best, once both searches for its position are complete. */
export function assessReply(reply: ReplyMove, target: Target | undefined, result: PositionAnalysis | undefined, color: Color): MoveVerdict {
  if (!target || !target.moves.includes(reply.uci) || !result || !result.movesDone || !result.bestDone) return PENDING
  const played = result.moves.get(reply.uci)
  const best = result.best
  if (!played || !best) return UNAVAILABLE
  // White-view scores from your side: the same flip as from the side to move.
  const own = toWhite(played.score, color)
  const top = toWhite(best.score, color)
  const ownTier = scoreTier(own)
  const topTier = scoreTier(top)
  if (ownTier === null || topTier === null) return UNAVAILABLE
  const scored = { status: 'scored' as const, played: own, depth: Math.min(played.depth, best.depth), best: { uci: best.uci, san: best.san, score: top } }
  // The two searches can disagree a little about the same move: it is never a mistake.
  if (best.uci === reply.uci) return { ...scored, loss: 0, mate: null, mistake: false }
  if (ownTier === 1 && topTier === 1) {
    const loss = Math.max(0, top.cp! - own.cp!)
    return { ...scored, loss, mate: null, mistake: loss > MISTAKE_CP }
  }
  return { ...scored, loss: null, mate: MATE_CHANGE[topTier + '>' + ownTier], mistake: ownTier < topTier }
}

// ---- your mistakes, by position ---------------------------------------------------------

/** One of your moves in the window after an opponent's deviation, in one game. */
export interface ReplyVisit {
  row: DeviationRow
  deviation: OpponentDeviation
  reply: ReplyMove
  /** Your move's place after the deviation: 1 for your first reply. */
  nth: number
}

/** A position you had to move in, within the window after an opponent's deviation. */
export interface ReplyPosition {
  /** The position before your move, without move counters. */
  key: string
  /** From the newest game. */
  fen: string
  /** Newest game first, each game once (its earliest move here). */
  visits: ReplyVisit[]
}

const time = (row: CheckedGame) => row.time ?? -Infinity

/** Every position you had to move in within the window after an opponent's deviation, with its
 * latest `limit` visits: encounters per position, as in My deviations. */
export function replyPositions(groups: readonly DeviationGroup[], window: number, limit = Infinity): ReplyPosition[] {
  const byKey = new Map<string, Map<string, ReplyVisit>>()
  for (const group of groups) {
    for (const { row, deviation } of group.episodes) {
      deviation.replies.slice(0, window).forEach((reply, i) => {
        const key = positionKey(reply.fen)
        let visits = byKey.get(key)
        if (!visits) byKey.set(key, (visits = new Map()))
        const id = gameId(row)
        const seen = visits.get(id)
        if (!seen || reply.ply < seen.reply.ply) visits.set(id, { row, deviation, reply, nth: i + 1 })
      })
    }
  }
  return [...byKey].map(([key, visits]) => {
    const sorted = [...visits.values()].sort((a, b) => time(b.row) - time(a.row)).slice(0, limit)
    return { key, fen: sorted[0].reply.fen, visits: sorted }
  })
}

/** A position where you made at least one significant mistake. */
export interface PositionMistakes {
  position: ReplyPosition
  /** Games where your move here was a significant mistake, newest first. */
  mistakes: ReplyVisit[]
}

/**
 * The positions where you made a significant mistake: most mistakes first, then the latest
 * mistake first, then the earlier move after the deviation. Unscored moves are neither good nor
 * bad, so they never flag a position.
 */
export function rankMistakes(positions: readonly ReplyPosition[], judge: (reply: ReplyMove) => MoveVerdict): PositionMistakes[] {
  const ranked: PositionMistakes[] = []
  for (const position of positions) {
    const mistakes = position.visits.filter((v) => judge(v.reply).mistake)
    if (mistakes.length) ranked.push({ position, mistakes })
  }
  return ranked.sort((a, b) => b.mistakes.length - a.mistakes.length ||
    time(b.mistakes[0].row) - time(a.mistakes[0].row) || a.mistakes[0].nth - b.mistakes[0].nth ||
    (a.position.key < b.position.key ? -1 : 1))
}

/**
 * A link to a game on its site, rebuilt from a recognized game id: Lichess's 8-character
 * id, or a Chess.com live or daily game number. Ids come from saved accounts
 * ("lichess:<id>", "chesscom:<game URL>") or from PGN Site/Link headers ("chess.com:live:<n>").
 * Never a URL taken as-is from a PGN or an API response.
 */
export function gameLink(sourceId: string | undefined): { href: string; site: string } | null {
  if (!sourceId) return null
  const lichess = /^lichess:([a-z0-9]{8})$/i.exec(sourceId)
  if (lichess) return { href: 'https://lichess.org/' + lichess[1], site: 'Lichess' }
  const chessCom = /^chess\.com:(live|daily):(\d{1,20})$/.exec(sourceId) ??
    /^chesscom:https?:\/\/(?:www\.)?chess\.com\/game\/(live|daily)\/(\d{1,20})\/?$/i.exec(sourceId)
  if (chessCom) return { href: `https://www.chess.com/game/${chessCom[1].toLowerCase()}/${chessCom[2]}`, site: 'Chess.com' }
  return null
}
