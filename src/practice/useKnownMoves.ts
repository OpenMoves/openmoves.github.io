import { useEffect, useRef, useState } from 'react'
import { openPractice, type PracticeDoc } from '../pages/actions'
import type { Color } from '../pgn/types'
import { listSlots, store } from '../storage/slots'
import { knownMoves, preparedMoves, type Prepared } from './knownMoves'
import type { useSavedGames } from './SavedGames'

/** What you play in any repertoire of this colour. One that can't be read is left out. */
async function prepare(doc: PracticeDoc, color: Color): Promise<Prepared> {
  const reps = [doc.rep]
  for (const { slot } of await listSlots(store(), 'practice')) {
    if (slot.color !== color || slot.id === doc.slot.id) continue
    const other = await openPractice(slot)
    if (other && 'rep' in other) reps.push(other.rep)
  }
  return preparedMoves(reps, color)
}

/** The cards of the moves your saved games show you know, once they have been looked through. */
export function useKnownMoves(doc: PracticeDoc, color: Color, games: ReturnType<typeof useSavedGames>) {
  const [known, setKnown] = useState<Set<string>>()
  const prepared = useRef<{ doc: PracticeDoc; moves: Promise<Prepared> }>(undefined)
  const { sources } = games
  // Half a history could make a move look better known than it is.
  const ready = !games.reading && !games.included.some((a) => a.busy)
  useEffect(() => {
    if (!ready) return
    if (!sources.length) return setKnown(undefined)
    const controller = new AbortController()
    const { signal } = controller
    if (prepared.current?.doc !== doc) {
      prepared.current = {
        doc,
        moves: prepare(doc, color).catch((error: unknown) => {
          // Read again next time.
          prepared.current = undefined
          throw error
        }),
      }
    }
    prepared.current.moves.then((prepared) => knownMoves(sources, prepared, color, signal)).then((next) => {
      if (!signal.aborted) setKnown(next)
    }).catch((error: unknown) => {
      // Nothing is marked then: the moves are simply still to be learned.
      if (!signal.aborted) console.warn('Couldn’t look through the saved games.', error)
    })
    return () => controller.abort()
  }, [ready, sources, doc, color])
  return known
}
