import { useEffect, useState } from 'react'
import type { Color } from '../pgn/types'
import { PracticeScreen } from '../practice/PracticeScreen'
import { navigate } from '../router'
import { SIDES } from '../storage/slots'
import { BackupLinks } from '../ui/BackupLinks'
import { AppHeader, Footer } from '../ui/Chrome'
import { sideName } from '../ui/format'
import { SlotCard } from '../ui/SlotCard'
import { openPractice, removeSlot, useSlotInfos, useSlotUpload, type PracticeDoc } from './actions'
import { LoadingScreen, StorageNote, useTitle } from './common'

export function PracticePage({ color }: { color: Color | null }) {
  return color ? <PracticeSlot key={color} color={color} /> : <PracticeHome />
}

function PracticeHome() {
  useTitle('OpenUp · Practice your openings')
  const { infos, refresh } = useSlotInfos('practice')
  const reduced = useSlotInfos('reduce').infos
  const { status, upload, fromReduce } = useSlotUpload('practice')
  return (
    <div className="start">
      <AppHeader page="practice" />
      <main className="start-main">
        <section className="hero">
          <h1>Practice your openings</h1>
          <p>
            Play the next move in positions from your repertoire. OpenUp mixes variations and brings back the moves
            you find difficult.
          </p>
        </section>
        <StorageNote />
        <div className="slots">
          {SIDES.map((c) => {
            const mine = reduced?.[c]
            return (
              <SlotCard
                key={c}
                tool="practice"
                color={c}
                info={infos?.[c]}
                status={status[c]}
                onUpload={(text, name) => void upload(c, text, name)}
                onOpen={() => navigate({ page: 'practice', color: c })}
                onRemove={async () => {
                  if (await removeSlot('practice', c)) void refresh()
                }}
                extra={
                  mine && (
                    <div className="from-reduce">
                      <button className="btn" onClick={() => void fromReduce(c)} disabled={status[c].busy}>
                        Use my reduced {sideName(c)} repertoire
                      </button>
                      <span className="muted small">
                        {mine.meta.fileName}, without the lines you switched off in Reduce
                      </span>
                    </div>
                  )
                }
              />
            )
          })}
        </div>
        <section className="how">
          <div>
            <strong>One new move at a time.</strong>
            <span>Play your side of the opening to reach each new move. On reviews, watch the lead-up.</span>
          </div>
          <div>
            <strong>As deep as you like.</strong>
            <span>Pick your chapters and adjust the move limit at any time, even during practice.</span>
          </div>
          <div>
            <strong>Spaced repetition.</strong>
            <span>Tricky moves return after a few other positions. Moves you remember wait longer.</span>
          </div>
        </section>
        <p className="saved-note muted">
          Your practice files and progress are remembered in this browser, White and Black separately.
        </p>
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

function PracticeSlot({ color }: { color: Color }) {
  useTitle(`OpenUp · Practice ${sideName(color)}`)
  const [state, setState] = useState<State>({ kind: 'loading', progress: null })

  useEffect(() => {
    let alive = true
    openPractice(color, (f) => alive && setState({ kind: 'loading', progress: f }))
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
  }, [color])

  if (state.kind === 'ready') {
    return <PracticeScreen color={color} doc={state.doc} onBack={() => navigate({ page: 'practice', color: null })} />
  }
  return (
    <LoadingScreen
      page="practice"
      title={`Opening your ${sideName(color)} practice file`}
      progress={state.kind === 'loading' ? state.progress : null}
      error={state.kind === 'error' ? state.message : null}
    />
  )
}
