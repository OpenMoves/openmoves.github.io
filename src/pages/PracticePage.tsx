import { useEffect, useState } from 'react'
import type { Color } from '../pgn/types'
import { PracticeScreen } from '../practice/PracticeScreen'
import { navigate } from '../router'
import type { Slot } from '../storage/slots'
import { BackupLinks } from '../ui/BackupLinks'
import { BrowseOpenings } from '../ui/BrowseOpenings'
import { AppHeader, Footer } from '../ui/Chrome'
import { repertoireName, sideName } from '../ui/format'
import { RepertoireLibrary } from '../ui/SlotCard'
import { openPractice, type PracticeDoc } from './actions'
import { LoadingScreen, StorageNote, useTitle } from './common'

export function PracticePage({ color, id }: { color: Color | null; id?: string }) {
  return color ? <PracticeSlot key={color + (id ?? '')} color={color} id={id} /> : <PracticeHome />
}

function PracticeHome() {
  useTitle('OpenUp · Repertoires')
  return (
    <div className="start">
      <AppHeader page="practice" />
      <main className="start-main">
        <section className="hero repertoire-heading">
          <h1>Repertoires</h1>
          <BrowseOpenings />
        </section>
        <StorageNote />
        <RepertoireLibrary tool="practice" />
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
  | { kind: 'ready'; doc: PracticeDoc }

function PracticeSlot({ color, id }: Slot) {
  const [state, setState] = useState<State>({ kind: 'loading', progress: null })
  useTitle(`OpenUp · ${state.kind === 'ready' ? repertoireName(state.doc.fileName) : 'Practice'} · ${sideName(color)}`)

  useEffect(() => {
    let alive = true
    openPractice({ color, id }, (f) => alive && setState({ kind: 'loading', progress: f }))
      .then((r) => {
        if (!alive) return
        if (!r) navigate({ page: 'practice', color: null }, { replace: true })
        else if ('error' in r) setState({ kind: 'error', message: r.error })
        else setState({ kind: 'ready', doc: r })
      })
      .catch((e: Error) => alive && setState({ kind: 'error', message: e.message }))
    return () => {
      alive = false
    }
  }, [color, id])

  if (state.kind === 'ready') {
    return <PracticeScreen color={color} doc={state.doc} onBack={() => navigate({ page: 'practice', color: null })} />
  }
  return (
    <LoadingScreen
      page="practice"
      title={`Loading ${sideName(color)} repertoire`}
      progress={state.kind === 'loading' ? state.progress : null}
      error={state.kind === 'error' ? state.message : null}
    />
  )
}
