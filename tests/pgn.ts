// PGN text to compared games, for tests: every game on its own, or a whole file reviewed the way
// an uploaded PGN is on the Review page.
import type { Color } from '../src/pgn/types'
import { createLineChecker, readPgnGames, type GameRow, type SavedLine } from '../src/practice/gameCheck'
import { pgnRecords } from '../src/practice/pgnFiles'
import { createReview } from '../src/practice/reviewGames'
import type { Repertoire } from '../src/repertoire'

/** Every game of a PGN compared with a repertoire, in file order. */
export async function checkGames(
  text: string, rep: Repertoire, color: Color, onProgress?: (fraction: number) => void,
  collectEncounters = false, collectDeviations = false,
): Promise<GameRow[]> {
  const check = createLineChecker(rep, color, collectEncounters, collectDeviations)
  return (await readPgnGames(text, onProgress)).map(({ line, ...game }) => typeof line === 'string'
    ? { ...game, result: null, error: line }
    : { ...game, ...check(line), error: '' })
}

/** The comparison of a PGN's only game. Throws when there isn't exactly one readable game. */
export async function checkGame(text: string, rep: Repertoire, color: Color) {
  const rows = await checkGames(text, rep, color)
  if (rows.length > 1) throw new Error('Choose one game at a time.')
  if (!rows[0].result) throw new Error(rows[0].error)
  return rows[0].result
}

/** The moves of a PGN's only game, or null. */
export async function readGameLine(text: string): Promise<SavedLine | null> {
  const games = await readPgnGames(text).catch(() => [])
  return games.length === 1 && typeof games[0].line !== 'string' ? games[0].line : null
}

/** A PGN reviewed as an uploaded file, with `player` as your name in it. */
export async function reviewPgn(
  text: string, rep: Repertoire, color: Color, player: string, recent = false, limit?: number, deviations = false,
) {
  const id = '0123456789abcdef'
  const { games } = pgnRecords(id, await readPgnGames(text))
  const source = { account: { provider: 'pgn', username: player, id, name: 'test.pgn' } as const, games, start: 0, end: Infinity }
  return createReview(rep, color, recent, limit, deviations)([source], new AbortController().signal)
}
