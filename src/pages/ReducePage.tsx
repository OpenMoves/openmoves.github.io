import { useEffect, useState } from 'react'
import type { LoadedDoc } from '../doc'
import type { Color } from '../pgn/types'
import { navigate } from '../router'
import type { Slot } from '../storage/slots'
import { BackupLinks } from '../ui/BackupLinks'
import { AppHeader, Footer } from '../ui/Chrome'
import { repertoireName, sideName } from '../ui/format'
import { ReviewScreen, type ReviewPosition } from '../ui/ReviewScreen'
import { RepertoireLibrary } from '../ui/SlotCard'
import { openReduce } from './actions'
import { LoadingScreen, StorageNote, useTitle } from './common'

export function ReducePage({ color, id }: { color: Color | null; id?: string }) {
  return color ? <ReduceSlot key={color + (id ?? '')} color={color} id={id} /> : <ReduceHome />
}

function ReduceHome() {
  useTitle('OpenUp · Choose lines to keep')
  return (
    <div className="start">
      <AppHeader page="reduce" />
      <main className="start-main">
        <section className="hero">
          <h1>Choose lines to keep</h1>
        </section>
        <StorageNote />
        <RepertoireLibrary tool="reduce" />
      </main>
      <Footer>
        <BackupLinks />
      </Footer>
    </div>
  )
}

type State =
  | { kind: 'loading'; progress: number | null }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; doc: LoadedDoc; initial: ReviewPosition | null }

function ReduceSlot({ color, id }: Slot) {
  const [state, setState] = useState<State>({ kind: 'loading', progress: null })
  useTitle(`OpenUp · Reduce · ${state.kind === 'ready' ? repertoireName(state.doc.fileName) : sideName(color)}`)

  useEffect(() => {
    let alive = true
    openReduce({ color, id }, (f) => alive && setState({ kind: 'loading', progress: f }))
      .then((r) => {
        if (!alive) return
        if (!r) navigate({ page: 'reduce', color: null }, { replace: true })
        else if ('error' in r) setState({ kind: 'error', message: r.error })
        else setState({ kind: 'ready', doc: r.doc, initial: r.initial })
      })
      .catch((e: Error) => alive && setState({ kind: 'error', message: e.message }))
    return () => {
      alive = false
    }
  }, [color, id])

  if (state.kind === 'ready') {
    return (
      <ReviewScreen
        doc={state.doc}
        color={color}
        initial={state.initial}
        onBack={() => navigate({ page: 'reduce', color: null })}
      />
    )
  }
  return (
    <LoadingScreen
      page="reduce"
      title={`Loading ${sideName(color)} repertoire`}
      progress={state.kind === 'loading' ? state.progress : null}
      error={state.kind === 'error' ? state.message : null}
    />
  )
}
