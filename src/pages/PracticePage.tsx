import type { Color } from '../pgn/types'
import { PracticeScreen } from '../practice/PracticeScreen'
import { useRoute } from '../router'
import { storageGuard, type Slot } from '../storage/slots'
import { sideName } from '../ui/format'
import { openPractice } from './actions'
import { OpenRepertoire } from './common'
import { LibraryPage } from './LibraryPage'

export function PracticePage({ color, id }: { color: Color | null; id?: string }) {
  return color ? <PracticeSlot key={color + (id ?? '')} color={color} id={id} /> : (
    <LibraryPage tool="practice" title="Repertoires"
      firstSteps="Pick a side, then choose a Lichess opening or import your own repertoire." />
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
