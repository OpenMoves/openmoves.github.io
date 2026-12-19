import { PracticeScreen } from '../practice/PracticeScreen'
import { useRoute } from '../router'
import { storageGuard, type Slot } from '../storage/slots'
import { sideName } from '../ui/format'
import { openPractice } from './actions'
import { OpenRepertoire } from './common'

export function PracticePage({ color, id }: Slot) {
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
