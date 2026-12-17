import { useEffect, useState } from 'react'
import type { LoadedDoc } from '../doc'
import type { Color } from '../pgn/types'
import { navigate } from '../router'
import type { Slot } from '../storage/slots'
import { AppHeader, Footer } from '../ui/Chrome'
import { repertoireName, sideName } from '../ui/format'
import { ReviewScreen, type ReviewPosition } from '../ui/ReviewScreen'
import { RepertoireLibrary } from '../ui/SlotCard'
import { useSlotInfos, openPracticeReduction, openReduce } from './actions'
import { LoadingScreen, StorageNote, useTitle } from './common'

export function ReducePage({ color, id, editPractice }: { color: Color | null; id?: string; editPractice?: boolean }) {
  if (!color) return <ReduceHome />
  return <ReduceSlot key={[color, id, editPractice].join('/')} color={color} id={id} editPractice={editPractice} />
}

function ReduceHome() {
  const library = useSlotInfos('reduce')
  useTitle('OpenMoves · Choose lines to keep')
  return (
    <div className="start">
      <AppHeader page="reduce" />
      <main className="start-main">
        <section className="hero">
          <h1>Choose lines to keep</h1>
          {library.infos?.length === 0 && (
            <p>Choose a side and import a repertoire. Remove variations before you practice or export.</p>
          )}
        </section>
        <StorageNote />
        <RepertoireLibrary tool="reduce" library={library} />
      </main>
      <Footer />
    </div>
  )
}

type State =
  | { kind: 'loading'; progress: number | null }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; doc: LoadedDoc; initial: ReviewPosition | null }

function ReduceSlot({ color, id, editPractice }: Slot & { editPractice?: boolean }) {
  const [state, setState] = useState<State>({ kind: 'loading', progress: null })
  const [attempt, setAttempt] = useState(0)
  useTitle(`OpenMoves · Reduce · ${state.kind === 'ready' ? repertoireName(state.doc.fileName) : sideName(color)}`)

  useEffect(() => {
    let alive = true
    const open = editPractice ? openPracticeReduction : openReduce
    open({ color, id }, (f) => alive && setState({ kind: 'loading', progress: f }))
      .then((r) => {
        if (!alive) return
        if (!r) navigate({ page: editPractice ? 'practice' : 'reduce', color: null }, { replace: true })
        else if ('error' in r) setState({ kind: 'error', message: r.error })
        else setState({ kind: 'ready', doc: r.doc, initial: r.initial })
      })
      .catch((e: unknown) => {
        if (alive)
          setState({ kind: 'error', message: (e instanceof Error && e.message) || 'Couldn’t read browser storage.' })
      })
    return () => {
      alive = false
    }
  }, [color, id, attempt, editPractice])

  if (state.kind === 'ready') {
    return (
      <ReviewScreen
        doc={state.doc}
        color={color}
        initial={state.initial}
        onBack={() => navigate(editPractice ? { page: 'practice', color, id } : { page: 'reduce', color: null })}
      />
    )
  }
  return (
    <LoadingScreen
      page="reduce"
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
