import type { Color } from '../pgn/types'
import { PracticeScreen } from '../practice/PracticeScreen'
import { useRoute } from '../router'
import { storageGuard, type Slot } from '../storage/slots'
import { BrowseOpenings } from '../ui/BrowseOpenings'
import { AppHeader, Footer } from '../ui/Chrome'
import { sideName } from '../ui/format'
import { RepertoireLibrary } from '../ui/SlotCard'
import { useSlotInfos, openPractice } from './actions'
import { OpenRepertoire, StorageNote, useTitle } from './common'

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

function PracticeSlot({ color, id }: Slot) {
  const { quiz } = useRoute()
  return (
    // A pasted repertoire can be named after the exact moves we're asking for: it isn't in the title.
    <OpenRepertoire page="practice" color={color} title={() => `${quiz ? 'Practice' : 'Study'} · ${sideName(color)}`}
      open={async (progress) => {
        // Keep delayed saves bound to the storage generation that opened this file,
        // even if a module remount starts opening another store during cleanup.
        const guard = storageGuard()
        const doc = await openPractice({ color, id }, progress)
        return !doc || 'error' in doc ? doc : { doc, guard }
      }}>
      {({ doc, guard }) => <PracticeScreen color={color} doc={doc} guard={guard} />}
    </OpenRepertoire>
  )
}
