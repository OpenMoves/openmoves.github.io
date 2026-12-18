import type { LoadedDoc } from '../doc'
import type { Color } from '../pgn/types'
import { navigate } from '../router'
import type { Slot } from '../storage/slots'
import { AppHeader, Footer } from '../ui/Chrome'
import { repertoireName, sideName } from '../ui/format'
import { ReviewScreen, type ReviewPosition } from '../ui/ReviewScreen'
import { RepertoireLibrary } from '../ui/SlotCard'
import { movedToStudy, openPracticeReduction, openReduce, useSlotInfos } from './actions'
import { OpenRepertoire, StorageNote, useTitle } from './common'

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
            <p>Choose a side and import a repertoire. Remove variations before you study or export.</p>
          )}
        </section>
        <StorageNote />
        <RepertoireLibrary tool="reduce" library={library} />
      </main>
      <Footer />
    </div>
  )
}

function ReduceSlot({ color, id, editPractice }: Slot & { editPractice?: boolean }) {
  const home = editPractice ? 'practice' : 'reduce'
  return (
    <OpenRepertoire page="reduce" color={color} home={home}
      title={(r: { doc: LoadedDoc; initial: ReviewPosition | null } | null) => 'Reduce · ' + (r ? repertoireName(r.doc.fileName) : sideName(color))}
      open={async (progress) => {
        if (editPractice) return openPracticeReduction({ color, id }, progress)
        const opened = await openReduce({ color, id }, progress)
        const moved = opened ? undefined : await movedToStudy({ color, id })
        return moved ? openPracticeReduction(moved, progress) : opened
      }}>
      {({ doc, initial }) => (
        <ReviewScreen doc={doc} color={color} initial={initial}
          onBack={() => navigate({ page: 'practice', ...doc.slot })} />
      )}
    </OpenRepertoire>
  )
}
