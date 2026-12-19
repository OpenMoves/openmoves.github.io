import { useDocumentTitle } from '@mantine/hooks'
import type { Tool } from '../storage/slots'
import { BrowseOpenings } from '../ui/BrowseOpenings'
import { AppHeader, Footer } from '../ui/Chrome'
import { RepertoireLibrary } from '../ui/SlotCard'
import { useSlotInfos } from './actions'
import { StorageNote } from './common'

const PAGES: Record<Tool, { title: string; firstSteps: string }> = {
  practice: {
    title: 'Repertoires',
    firstSteps: 'Pick a side, then choose a Lichess opening or import your own repertoire.',
  },
  reduce: {
    title: 'Reduce',
    firstSteps: 'Choose a side and import a repertoire. Remove variations before you study or export.',
  },
}

/** Study's and Reduce's start page: your repertoires for each side. One page, so its cards can move between the two. */
export function LibraryPage({ tool }: { tool: Tool }) {
  const library = useSlotInfos(tool)
  const { title, firstSteps } = PAGES[tool]
  useDocumentTitle('OpenMoves · ' + title)
  return (
    <div className="start">
      <AppHeader page={tool} />
      <main className="start-main">
        <section className="hero">
          <h1>Repertoires</h1>
          <BrowseOpenings key={tool} tool={tool} />
          {library.infos?.length === 0 && <p>{firstSteps}</p>}
        </section>
        <StorageNote />
        <RepertoireLibrary page={tool} library={library} />
      </main>
      <Footer />
    </div>
  )
}
