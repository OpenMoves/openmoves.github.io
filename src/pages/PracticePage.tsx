import { useEffect, useState } from 'react'
import type { Color } from '../pgn/types'
import { PracticeScreen } from '../practice/PracticeScreen'
import { navigate, useRoute } from '../router'
import type { Guard } from '../storage/generation'
import { currentStore, storageGuard, type Slot } from '../storage/slots'
import { BrowseOpenings } from '../ui/BrowseOpenings'
import { AppHeader, Footer } from '../ui/Chrome'
import { sideName } from '../ui/format'
import { RepertoireLibrary } from '../ui/SlotCard'
import { useSlotInfos, openPractice, type PracticeDoc } from './actions'
import { LoadingScreen, StorageNote, useTitle } from './common'

export function PracticePage({ color, id }: { color: Color | null; id?: string }) {
  return color ? <PracticeSlot key={color + (id ?? '')} color={color} id={id} /> : <PracticeHome />
}

function PracticeHome() {
  const library = useSlotInfos('practice')
  useTitle('OpenMoves · Repertoires')
  return (
    <div className="start">
      <AppHeader page="practice" />
      <main className="start-main">
        <section className="hero repertoire-heading">
          <h1>Repertoires</h1>
          <BrowseOpenings />
          {library.infos?.length === 0 && (
            <p>Pick a side, then choose a Lichess opening or import your own repertoire.</p>
          )}
        </section>
        <StorageNote />
        <RepertoireLibrary tool="practice" library={library} />
      </main>
      <Footer />
    </div>
  )
}

type State =
  | { kind: 'loading'; progress: number | null }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; doc: PracticeDoc; guard: Guard }

function PracticeSlot({ color, id }: Slot) {
  const [state, setState] = useState<State>({ kind: 'loading', progress: null })
  const [attempt, setAttempt] = useState(0)
  const { quiz } = useRoute()
  // A pasted repertoire can be named after the exact moves we're asking for.
  useTitle(`OpenMoves · ${quiz ? 'Practice' : 'Study'} · ${sideName(color)}`)

  useEffect(() => {
    // Keep delayed saves bound to the storage generation that opened this file,
    // even if a module remount starts opening another store during cleanup.
    if (!currentStore()) return
    const guard = storageGuard()
    let alive = true
    openPractice({ color, id }, (f) => alive && setState({ kind: 'loading', progress: f }))
      .then((r) => {
        if (!alive) return
        if (!r) navigate({ page: 'practice', color: null }, { replace: true })
        else if ('error' in r) setState({ kind: 'error', message: r.error })
        else setState({ kind: 'ready', doc: r, guard })
      })
      .catch((e: unknown) => {
        if (alive)
          setState({ kind: 'error', message: (e instanceof Error && e.message) || 'Couldn’t read browser storage.' })
      })
    return () => {
      alive = false
    }
  }, [color, id, attempt])

  if (state.kind === 'ready' && state.guard) {
    return <PracticeScreen color={color} doc={state.doc} guard={state.guard} onBack={() => navigate({ page: 'practice', color: null })} />
  }
  return (
    <LoadingScreen
      page="practice"
      title={`Loading ${sideName(color)} repertoire`}
      progress={state.kind === 'loading' ? state.progress : null}
      error={state.kind === 'error' ? state.message : null}
      retry={() => {
        setState({ kind: 'loading', progress: null })
        setAttempt((n) => n + 1)
      }}
    />
  )
}
