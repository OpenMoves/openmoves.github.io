import { useDocumentTitle } from '@mantine/hooks'
import type { Tool } from '../storage/slots'
import { BrowseOpenings } from '../ui/BrowseOpenings'
import { AppHeader, Footer } from '../ui/Chrome'
import { RepertoireLibrary } from '../ui/SlotCard'
import { useSlotInfos } from './actions'
import { StorageNote } from './common'

/** Study's and Reduce's start page: your repertoires for each side. */
export function LibraryPage({ tool, title, firstSteps }: { tool: Tool; title: string; firstSteps: string }) {
  const library = useSlotInfos(tool)
  useDocumentTitle('OpenMoves · ' + title)
  return (
    <div className="start">
      <AppHeader page={tool} />
      <main className="start-main">
        <section className="hero">
          <h1>Repertoires</h1>
          <BrowseOpenings tool={tool} />
          {library.infos?.length === 0 && <p>{firstSteps}</p>}
        </section>
        <StorageNote />
        <RepertoireLibrary tool={tool} library={library} />
      </main>
      <Footer />
    </div>
  )
}
