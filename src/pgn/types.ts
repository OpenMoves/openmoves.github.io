export type Color = 'w' | 'b'

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'

/** The side to move in a FEN. */
export const turnOf = (fen: string): Color => (fen.split(' ')[1] === 'b' ? 'b' : 'w')

/** One move in a game tree, as it appears in the source PGN. */
export interface MoveNode {
  /** Canonical SAN as produced by chess.js ('--' for a null move, '' for the root). */
  san: string
  /** Origin / destination squares ('' for the root and for null moves). */
  from: string
  to: string
  /** Position after the move (for the root: the starting position). */
  fen: string
  nags: number[]
  /** Comments written before the move, e.g. `( {Also possible} 5... a6 )`. */
  commentsBefore: string[]
  /** Comments after the move. For the root these are the game's opening comments. */
  commentsAfter: string[]
  /** children[0] is the main continuation, the rest are variations. */
  children: MoveNode[]
}

/** One game (a "chapter" in a study) of the uploaded PGN. */
export interface Game {
  index: number
  /** For mainline-only imports, the 1-based source number including skipped games. */
  fileGameNo?: number
  headers: [string, string][]
  startFen: string
  root: MoveNode
  result: string
}

export interface ParseWarning {
  message: string
  /** Set when the parser discarded a continuation or an entire game. */
  skipped?: 'line' | 'game'
  line?: number
  /** Number of the game in the file (1-based, skipped games included), if known. */
  game?: number
}

export interface ParseResult {
  games: Game[]
  warnings: ParseWarning[]
}
