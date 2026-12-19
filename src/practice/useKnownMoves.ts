import { useEffect, useRef, useState } from 'react'
import { openPractice, type PracticeDoc } from '../pages/actions'
import type { Color } from '../pgn/types'
import { listSlots, store } from '../storage/slots'
import { knownMoves, preparedMoves, type Played, type Prepared } from './knownMoves'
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

/** What your saved games say about your moves, once they have been looked through. */
export function useKnownMoves(doc: PracticeDoc, color: Color, games: ReturnType<typeof useSavedGames>) {
  const [played, setPlayed] = useState<Played>()
  const prepared = useRef<{ doc: PracticeDoc; moves: Promise<Prepared> }>(undefined)
  const { sources, reading } = games
  const busy = games.included.some((a) => a.busy)
  const some = sources.length > 0
  useEffect(() => {
    if (reading) return
    if (!some) return setPlayed(undefined)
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
    prepared.current.moves.then((prepared) => knownMoves(sources, prepared, color, signal)).then(({ known, met }) => {
      // Half a history could make a move look better known than it is.
      if (!signal.aborted) setPlayed({ known: busy ? new Set() : known, met })
    }).catch((error: unknown) => {
      if (signal.aborted) return
      // Nothing is marked then: the moves are simply still to be learned.
      console.warn('Couldn’t look through the saved games.', error)
      setPlayed({ known: new Set(), met: new Map() })
    })
    return () => controller.abort()
    // While games load, what was there at first is enough: it is looked through again at the end.
  }, [reading, some, busy ? null : sources, busy, doc, color])
  return { ...played, reading: !played && (reading || some) }
}
