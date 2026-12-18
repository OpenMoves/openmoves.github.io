import { getHeader } from '../pgn/headers'
import { parsePgnAsync } from '../pgn/parse'
import type { Color, Game } from '../pgn/types'
import { getLive, positionKey, type PNode, type RNode, type Repertoire } from '../repertoire'
import { sideName } from '../ui/format'
import type { Provider, RecordData } from './gameSources'
import { scanDeviation, type DeviationScan } from './opponentDeviations'

type PlayedMove = Pick<RNode, 'san' | 'from' | 'to' | 'color' | 'moveNo'>

interface Decision {
  kind: 'own' | 'opponent' | 'end' | 'prepared'
  /** Index in the actual game. Move numbers can differ in a repertoire starting from a FEN. */
  ply: number
  played: PlayedMove
  position: PNode
  prepared: RNode[]
}

export type GameCheck = {
  moves: PlayedMove[]
  /** The game entered a known position after an unfamiliar move order or a different start. */
  rejoined: boolean
} & (Decision | { kind: 'covered' } | { kind: 'unrelated' })

/** A validated mainline, independent of the repertoire and the chosen side.
 * Keep exact position keys (including the final one) for transpositions,
 * and just the squares and canonical SAN for each move. */
export interface SavedLine {
  white: string
  black: string
  moveNo: number
  positions: string[]
  moves: string[]
}

const storedKey = /^(?:[prnbqkPRNBQK1-8]{1,8}\/){7}[prnbqkPRNBQK1-8]{1,8} [wb] (?:-|[KQkq]{1,4}) (?:-|[a-h][36])$/
const storedMove = /^[a-h][1-8][a-h][1-8][a-h1-8KQRBNOx=+#-]{2,8}$/

/** Check the storage format without replaying thousands of games in chess.js. */
export function isSavedLine(value: unknown): value is SavedLine {
  if (!value || typeof value !== 'object') return false
  const { white, black, moveNo, positions, moves } = value as SavedLine
  if (typeof white !== 'string' || typeof black !== 'string' || !Number.isSafeInteger(moveNo) || moveNo < 1) return false
  if (!Array.isArray(moves) || !moves.length || !Array.isArray(positions) || positions.length !== moves.length + 1) return false
  for (const key of positions) if (typeof key !== 'string' || !storedKey.test(key)) return false
  for (const move of moves) if (typeof move !== 'string' || !storedMove.test(move)) return false
  return true
}

const noMoves = 'Paste or upload a game PGN with moves.'

function mainline(game: Game): SavedLine | string {
  if (['white', 'black'].some((key) => game.headers.filter(([k]) => k.toLowerCase() === key).length > 1))
    return 'Duplicate player headers.'
  if (!game.root.children.length) return noMoves
  const positions = [positionKey(game.startFen)]
  const moves: string[] = []
  for (let next = game.root.children[0]; next; next = next.children[0]) {
    if (!next.from) return 'The game contains a null move. Check the played moves.'
    moves.push(next.from + next.to + next.san)
    positions.push(positionKey(next.fen))
  }
  return {
    white: playerName(game, 'White'),
    black: playerName(game, 'Black'),
    moveNo: Number(game.startFen.split(' ')[5]) || 1,
    positions, moves,
  }
}

/** Never accept a legal prefix of a malformed game. */
async function readOneGame(text: string, onProgress?: (fraction: number) => void) {
  if (!text || text.length > 256_000) return null
  const { games, warnings } = await parsePgnAsync(text, onProgress, { mainlineOnly: true })
  return warnings.length || games.length !== 1 ? null : games[0]
}

export async function readGameLine(text: string, onProgress?: (fraction: number) => void): Promise<SavedLine | null> {
  const game = await readOneGame(text, onProgress)
  if (!game) return null
  const line = mainline(game)
  return typeof line === 'string' ? null : line
}

export const noMovesPlayed = 'No moves played'
export const invalidMoves = 'Invalid game or moves'
export const conflictingNames = 'Conflicting player names'

export function checkLineNames(record: RecordData, line: SavedLine) {
  if ((line.white && line.white.toLowerCase() !== record.white.toLowerCase()) ||
      (line.black && line.black.toLowerCase() !== record.black.toLowerCase())) return conflictingNames
  return line
}

// Chess.com puts a numeric ID in the archive URL and can put the game UUID
// in the PGN Link. Require the same game, account, color and final position
// before reconciling a different opponent name. Never follow the PGN link.
function sameFinalPosition(fen: string, final: string, last?: string) {
  const reported = positionKey(fen)
  if (reported === final) return true
  // Some FEN writers record the square passed by every double pawn push.
  // chess.js omits it if there is no legal capture. Only allow that precise
  // difference, proved by the last validated move, never a missing legal right.
  if (!last || !final.endsWith(' -')) return false
  const [from, rank, to, end, pawn] = last
  if (from !== to || pawn !== from) return false
  const target = rank === '2' && end === '4' ? '3' : rank === '7' && end === '5' ? '6' : null
  return !!target && reported === final.slice(0, -1) + from + target
}

function confirmsGame(record: RecordData, game: Game, name: string, final: string, last?: string) {
  const proof = record.chessCom
  if (!proof || typeof proof.fen !== 'string' || !sameFinalPosition(proof.fen, final, last) ||
      typeof proof.uuid !== 'string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(proof.uuid)) return false
  const kind = /^https:\/\/www\.chess\.com\/game\/(live|daily)\/\d+$/i.exec(record.id)?.[1]
  const links = game.headers.filter(([key]) => key.toLowerCase() === 'link')
  if (!kind || links.length !== 1) return false
  const link = links[0][1].trim()
  if (link !== record.id && link.toLowerCase() !== ('https://www.chess.com/game/' + kind + '/' + proof.uuid).toLowerCase())
    return false
  const white = playerName(game, 'White').toLowerCase()
  const black = playerName(game, 'Black').toLowerCase()
  if (!name || !white || !black || !record.white || !record.black || (white === name) === (black === name)) return false
  return (white === name) === (record.white.toLowerCase() === name) &&
    (black === name) === (record.black.toLowerCase() === name)
}

/** Shared by account imports, custom searches and replay of uncached moves. */
export async function readPublicLine(
  record: RecordData, provider: Provider, name: string, signal: AbortSignal,
): Promise<SavedLine | typeof invalidMoves | typeof noMovesPlayed | typeof conflictingNames> {
  const progress = () => signal.throwIfAborted()
  const game = await readOneGame(record.pgn, progress).catch(() => null)
  signal.throwIfAborted()
  if (!game) return invalidMoves
  const line = mainline(game)
  if (typeof line === 'string') {
    if (provider === 'chesscom' && line === noMoves && /^(1-0|0-1|1\/2-1\/2)$/.test(game.result) &&
        getHeader(game, 'Result') === game.result && record.pgn.trimEnd().endsWith(game.result) &&
        confirmsGame(record, game, name, positionKey(game.startFen)))
      return noMovesPlayed
    return invalidMoves
  }
  if (checkLineNames(record, line) !== conflictingNames) return line
  if (provider === 'chesscom' && confirmsGame(record, game, name, line.positions.at(-1)!, line.moves.at(-1)))
    return { ...line, white: record.white, black: record.black }
  return conflictingNames
}

/** Index live preparation once per comparison, never store book nodes or verdicts.
 * `collectDeviations` adds the game's opponent deviations as seen by the
 * opponent-deviation review, with your moves after each surprise. */
export function createLineChecker(rep: Repertoire, color: Color, collectEncounters = false, collectDeviations = false) {
  const book = new Map(getLive(rep).order.map((p) => [p.key, p]))
  return (line: SavedLine): { result: GameCheck; encounters?: Encounter[]; deviation?: DeviationScan } => {
    const encounters: Encounter[] | undefined = collectEncounters ? [] : undefined
    const result = matchLine(line, book, color, encounters)
    if (!collectDeviations) return { result, encounters }
    return { result, encounters, deviation: scanDeviation(line, book, color) }
  }
}

function matchLine(
  line: SavedLine,
  book: Map<string, PNode>,
  color: Color,
  encounters?: Encounter[],
): GameCheck {
  const moves: PlayedMove[] = []
  const visited = new Set<PNode>()
  let rejoined = false
  let departure: Decision | undefined
  let moveNo = line.moveNo
  let turn: Color = line.positions[0].includes(' b ') ? 'b' : 'w'
  for (const key of line.positions) {
    const position = book.get(key)
    // A transposition can restore coverage, even on the last move. Repeating
    // a position already seen in this game alone doesn't erase the first gap.
    if (position && !(departure && visited.has(position))) {
      if (departure || (moves.length && !visited.size)) rejoined = true
      visited.add(position)
      departure = undefined
    }
    const next = line.moves[moves.length]
    if (!next) break
    const played: PlayedMove = {
      san: next.slice(4),
      from: next.slice(0, 2),
      to: next.slice(2, 4),
      color: turn,
      moveNo,
    }
    // A return to a known position is another encounter even when it
    // doesn't erase the first departure. No move or no prep means no decision.
    if (encounters && position && played.color === color && position.moves.some((m) => m.enabled && m.from)) {
      encounters.push({ position, ply: moves.length })
    }
    if (position && !departure) {
      const prepared = position.moves.filter((m) => m.enabled && m.from)
      if (!prepared.some((m) => m.san === played.san)) {
        const kind = !prepared.length ? 'end' : played.color === color ? 'own' : 'opponent'
        departure = { kind, ply: moves.length, played, position, prepared }
      }
    }
    moves.push(played)
    if (turn === 'b') moveNo++
    turn = turn === 'w' ? 'b' : 'w'
  }
  return departure
    ? { ...departure, moves, rejoined }
    : { kind: visited.size ? 'covered' : 'unrelated', moves, rejoined }
}

export type Encounter = Pick<Decision, 'position' | 'ply'>

export interface GameRow {
  number: number
  provider?: Provider
  /** A game-specific identifier from a PGN export, when one is available. */
  sourceId?: string
  white: string
  black: string
  date: string
  time?: number
  encounters?: Encounter[]
  /** Only when the comparison asked for opponent deviations. */
  deviation?: DeviationScan
  /** A downloaded game's moves, kept with its deviations so they can be compared again. */
  line?: SavedLine
  result: GameCheck | null
  error: string
}

// Matching players, dates and even identical moves can be different games.
// Only use recognized game links. Never follow a URL supplied by a PGN.
function sourceId(game: Game): string | undefined {
  let id: string | undefined
  for (const [tag, value] of game.headers) {
    if (!/^(site|link)$/i.test(tag)) continue
    const link = value.trim().split(/[?#]/, 1)[0]
    const lichess = /^https?:\/\/(?:www\.)?lichess\.org\/([a-z0-9]{8})(?:\/(?:white|black))?\/?$/i.exec(link)
    const chessCom = /^https?:\/\/(?:www\.)?chess\.com\/game\/(live|daily)\/(\d+)\/?$/i.exec(link)
    let key: string
    if (lichess && !/^(analysis|practice|training|openings|features)$/.test(lichess[1])) {
      key = 'lichess:' + lichess[1]
    } else if (chessCom) {
      key = 'chess.com:' + chessCom[1].toLowerCase() + ':' + chessCom[2]
    } else continue
    if (id && id !== key) return undefined
    id = key
  }
  return id
}

function playerName(game: Game, side: string): string {
  const name = getHeader(game, side)?.trim() ?? ''
  return /^([?*.-]+|unknown|anonymous|n\/a)$/i.test(name) ? '' : name
}

// PGN dates may be absent or partial. Never normalize e.g. February 30
// into March, or infer a date from an event or account creation date.
function pgnDate(game: Game): { date: string; time?: number } {
  for (const field of ['UTCDate', 'Date']) {
    const day = getHeader(game, field)?.trim().replaceAll('.', '-')
    if (!day || !/^\d{4}-\d\d-\d\d$/.test(day) || day.startsWith('0000')) continue
    const midnight = Date.parse(day + 'T00:00:00Z')
    if (!Number.isFinite(midnight) || new Date(midnight).toISOString().slice(0, 10) !== day) continue
    const clock = (getHeader(game, 'UTCTime') ?? (field === 'Date' ? getHeader(game, 'Time') : ''))?.trim()
    if (!clock || !/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(clock)) return { date: day, time: midnight }
    return { date: day + ' ' + clock, time: Date.parse(day + 'T' + clock + 'Z') }
  }
  return { date: 'Date unknown' }
}

/** Parse once, index the full repertoire once and never merge played games.
 * A warning invalidates that game, including any otherwise legal prefix. */
export async function checkGames(
  text: string,
  rep: Repertoire,
  color: Color,
  onProgress?: (fraction: number) => void,
  collectEncounters = false,
  collectDeviations = false,
): Promise<GameRow[]> {
  return createGameChecker(rep, color, collectEncounters, collectDeviations)(text, onProgress)
}

export function createGameChecker(rep: Repertoire, color: Color, collectEncounters = false, collectDeviations = false) {
  const check = createLineChecker(rep, color, collectEncounters, collectDeviations)
  // Opponent deviations list games newest first, so they need parsed dates too.
  const dated = collectEncounters || collectDeviations
  return (text: string, onProgress?: (fraction: number) => void) =>
    checkAgainst(text, check, collectEncounters, onProgress, dated)
}

async function checkAgainst(
  text: string,
  check: ReturnType<typeof createLineChecker>,
  collectEncounters: boolean,
  onProgress?: (fraction: number) => void,
  dated = collectEncounters,
): Promise<GameRow[]> {
  const { games, warnings } = await parsePgnAsync(text, onProgress, { mainlineOnly: true })
  const errors = new Map<number, string>()
  for (const warning of warnings) {
    if (!warning.game) throw new Error(warning.message)
    if (!errors.has(warning.game)) errors.set(warning.game, warning.message)
  }
  const rows: GameRow[] = []
  for (const game of games) {
    const number = game.fileGameNo ?? game.index + 1
    const dates = dated ? pgnDate(game) : { date: getHeader(game, 'Date')?.trim() ?? '' }
    const line = errors.get(number) ?? mainline(game)
    errors.delete(number)
    const row = { number, sourceId: sourceId(game), ...dates }
    if (typeof line === 'string') {
      rows.push({
        ...row, white: playerName(game, 'White'), black: playerName(game, 'Black'),
        encounters: collectEncounters ? [] : undefined, result: null, error: line,
      })
    } else {
      rows.push({ ...row, white: line.white, black: line.black, ...check(line), error: '' })
    }
  }
  // Invalid starting positions and unsupported variants can have no parsed tree.
  for (const [number, error] of errors) rows.push({ number, white: '', black: '', date: '', result: null, error })
  if (!rows.length) throw new Error(noMoves)
  return rows.sort((a, b) => a.number - b.number)
}

/** Opponent deviations of downloaded games, compared again with the repertoire as it is
 * now (after a response was added). Null when a row didn't keep its moves. */
export function recheckDeviations(rows: GameRow[], rep: Repertoire, color: Color): GameRow[] | null {
  if (rows.some((row) => !row.line && !row.error)) return null
  const check = createLineChecker(rep, color, false, true)
  return rows.map((row) => {
    if (!row.line) return row
    const { result, deviation } = check(row.line)
    return { ...row, result, deviation }
  })
}

export function singleGame(rows: GameRow[]): GameCheck {
  if (rows.length > 1) throw new Error('Choose one game at a time.')
  if (!rows[0]?.result) throw new Error(rows[0]?.error || noMoves)
  return rows[0].result
}

export async function checkGame(text: string, rep: Repertoire, color: Color): Promise<GameCheck> {
  return singleGame(await checkGames(text, rep, color))
}

export type CheckedGame = GameRow & { result: GameCheck }

/** These games cannot be attributed even after the player chooses a name. */
export type Players = Pick<GameRow, 'white' | 'black' | 'error'>

export function gameIssue({ white, black, error }: Players): string {
  if (error) return error
  if (!white && !black) return ''
  if (!white || !black) return 'Missing a player name'
  if (white.toLowerCase() === black.toLowerCase()) return 'Same name on both sides'
  return ''
}

/**
 * Whose games these are: the one name on every named game of a PGN with two or more of them,
 * as first written. Empty when no name, or more than one, is on all of them.
 */
export function ownerOf(rows: readonly Players[]): string {
  const named = rows.filter((row) => !gameIssue(row) && (row.white || row.black))
  if (named.length < 2) return ''
  const common = [named[0].white, named[0].black].filter((name) =>
    named.every((row) => [row.white, row.black].some((other) => other.toLowerCase() === name.toLowerCase())))
  return common.length === 1 ? common[0] : ''
}

export function playerIssue(game: Players, color: Color, name: string, includeUnnamed = false) {
  const issue = gameIssue(game)
  if (issue) return issue
  const mine = (color === 'w' ? game.white : game.black).toLowerCase()
  const opponent = (color === 'w' ? game.black : game.white).toLowerCase()
  if (!mine && !opponent) return includeUnnamed ? '' : 'Missing player names'
  if (!name) return 'Choose your player name'
  if (opponent === name) return 'You played ' + sideName(color === 'w' ? 'b' : 'w')
  return mine === name ? '' : 'Different players'
}

/** An explicit unnamed-game choice never overrides contradictory or partial headers. */
export function filterGames(rows: GameRow[], color: Color, player: string, includeUnnamed: boolean) {
  const checked: CheckedGame[] = []
  const skipped: { game: GameRow; reason: string }[] = []
  const name = player.trim().toLowerCase()
  const seen = new Set<string>()
  for (const game of rows) {
    const reason = playerIssue(game, color, name, includeUnnamed)
    if (reason || !game.result) skipped.push({ game, reason })
    else if (game.sourceId && seen.has(game.sourceId)) skipped.push({ game, reason: 'Duplicate game' })
    else {
      if (game.sourceId) seen.add(game.sourceId)
      checked.push({ ...game, result: game.result })
    }
  }
  return { checked, skipped }
}
