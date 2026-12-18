// PGN files uploaded on the Review page. A checked file is reviewed beside the Lichess and
// Chess.com accounts; every file stays saved in this browser until it is deleted.

import { randomId } from '../storage/keys'
import type { KV } from '../storage/kv'
import { PGN_FILE_PREFIX, parsePgnFileKey } from '../storage/registry'
import { gameIssue, invalidMoves, ownerOf, readPgnGames, type PgnGame } from './gameCheck'
import type { ReviewGame } from './reviewGames'

/** What `pgn-files/v1/<id>` holds. The PGN itself is at `pgn-files/v1/<id>/text`. */
export interface PgnFile {
  name: string
  /** How many games it has. */
  games: number
  /** Your name in its games, once chosen. Not needed when one name is on all of them. */
  player: string
  included: boolean
  savedAt: number
}

export type SavedPgn = PgnFile & { id: string }

export const pgnFileKey = (id: string) => PGN_FILE_PREFIX + id
const textKey = (id: string) => pgnFileKey(id) + '/text'

export function isPgnFile(value: unknown): value is PgnFile {
  if (!value || typeof value !== 'object') return false
  const { name, games, player, included, savedAt } = value as PgnFile
  return typeof name === 'string' && Number.isSafeInteger(games) && games > 0 && typeof player === 'string' &&
    typeof included === 'boolean' && Number.isSafeInteger(savedAt)
}

/** The saved files, in upload order. */
export async function readPgnFiles(kv: KV): Promise<SavedPgn[]> {
  const ids = (await kv.keys()).flatMap((key) => {
    const parsed = parsePgnFileKey(key)
    return parsed && !parsed.text ? [parsed.id] : []
  })
  const files = await Promise.all(ids.map(async (id) => {
    const file = await kv.get(pgnFileKey(id))
    return isPgnFile(file) ? { ...file, id } : null
  }))
  return files.filter((file) => file !== null).sort((a, b) => a.savedAt - b.savedAt)
}

/** Saves a file that has games. Throws with a readable message when it has none. */
export async function addPgnFile(kv: KV, name: string, text: string): Promise<SavedPgn> {
  const games = await readPgnGames(text)
  const id = randomId()
  const file: PgnFile = { name, games: games.length, player: '', included: true, savedAt: Date.now() }
  await kv.put({ [pgnFileKey(id)]: file, [textKey(id)]: text })
  read.set(id, Promise.resolve(pgnRecords(id, games)))
  return { ...file, id }
}

/** Keeps a change to the checkbox or the chosen name. */
export async function savePgnFile(kv: KV, { id, ...file }: SavedPgn) {
  await kv.put({ [pgnFileKey(id)]: file })
}

export async function removePgnFile(kv: KV, id: string) {
  await kv.put({ [pgnFileKey(id)]: undefined, [textKey(id)]: undefined })
  read.delete(id)
}

export interface PgnGames {
  games: ReviewGame[]
  /** The players, most games first. */
  names: string[]
  /** The one name on all of its named games, when there is one: yours. */
  owner: string
}

// A saved file's text never changes, so each one is read once per visit.
const read = new Map<string, Promise<PgnGames>>()

export function pgnFileGames(kv: KV, id: string): Promise<PgnGames> {
  let games = read.get(id)
  if (!games) {
    games = kv.get(textKey(id)).then(async (text) => {
      if (typeof text !== 'string') throw new Error('This file’s games are missing. Delete it and upload it again.')
      return pgnRecords(id, await readPgnGames(text))
    })
    games.catch(() => read.delete(id))
    read.set(id, games)
  }
  return games
}

/**
 * A file's games as saved games. A game's id is its Lichess or Chess.com link when it has one,
 * so a game in two files counts once. Games without an exact time count as played in file order:
 * with a date, on that day, and without one, before every dated game.
 */
export function pgnRecords(file: string, games: PgnGame[]): PgnGames {
  const counts = new Map<string, { name: string; games: number }>()
  const records = games.map(({ number, sourceId, white, black, date, time, line }, i): ReviewGame => {
    // One reason for every unreadable game, as for an account's, so skipped games add up.
    const error = typeof line === 'string' ? invalidMoves : ''
    if (!gameIssue({ white, black, error })) {
      for (const name of [white, black].filter(Boolean)) {
        const count = counts.get(name.toLowerCase()) ?? { name, games: 0 }
        count.games++
        counts.set(name.toLowerCase(), count)
      }
    }
    return {
      id: sourceId ?? 'pgn:' + file + ':' + number,
      time: time === undefined ? i + 1 : date.length === 10 ? time + i : time,
      date, white, black, pgn: '', error,
      ...typeof line !== 'string' && { line },
    }
  })
  const names = [...counts.values()].sort((a, b) => b.games - a.games || a.name.localeCompare(b.name)).map((c) => c.name)
  return { games: records, names, owner: ownerOf(records) }
}
