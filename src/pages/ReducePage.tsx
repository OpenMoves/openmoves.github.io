import type { LoadedDoc } from '../doc'
import type { Slot } from '../storage/slots'
import { repertoireName, sideName } from '../ui/format'
import { ReviewScreen, type ReviewPosition } from '../ui/ReviewScreen'
import { movedToStudy, openPracticeReduction, openReduce } from './actions'
import { OpenRepertoire } from './common'

export function ReducePage({ color, id, editPractice }: Slot & { editPractice?: boolean }) {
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
        <ReviewScreen doc={doc} color={color} initial={initial} />
      )}
    </OpenRepertoire>
  )
}
