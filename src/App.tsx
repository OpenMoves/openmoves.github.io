import { Button } from '@mantine/core'
import { useEffect, useState } from 'react'
// Before every other style: Mantine's, which any of ours may adjust.
import { Theme } from './ui/theme'
import { analysis } from './engine/analysis'
import { keepGamesCurrent } from './practice/accountLoads'
import { DataPage, StaleBanner } from './pages/DataPage'
import { GamesPage } from './pages/GamesPage'
import { mergeStudyCopies } from './pages/mergeCopies'
import { LibraryPage } from './pages/LibraryPage'
import { PracticePage } from './pages/PracticePage'
import { ReducePage } from './pages/ReducePage'
import { useRoute } from './router'
import type { KV } from './storage/kv'
import { initStorage, currentStore } from './storage/slots'
import { AppHeader, SkipLink } from './ui/Chrome'
import { DialogHost } from './ui/dialogs'

export function App() {
  const route = useRoute()
  const [opened, setOpened] = useState<KV | 'failed' | null>(null)
  const loading = opened !== 'failed' && (!opened || opened !== currentStore())

  useEffect(() => {
    if (!loading) return
    let active = true
    void initStorage().then(
      async kv => {
        // Stockfish starts from the positions it scored on earlier visits.
        analysis.keepScores(kv)
        // What can't be joined now stays as it is, and is tried again on the next visit.
        await mergeStudyCopies(kv).catch(() => {})
        if (active) setOpened(kv)
      },
      () => active && setOpened('failed'),
    )
    return () => {
      active = false
    }
  }, [loading])

  useEffect(() => {
    if (opened && opened !== 'failed') return keepGamesCurrent()
  }, [opened])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [route.page, route.color, route.id, route.editPractice])

  return (
    <Theme>
      <SkipLink />
      {!opened || opened === 'failed' || loading ? (
        <>
          <AppHeader page={route.page} />
          <main className="start-main">
            {loading ? (
              <p role="status">Opening your repertoires…</p>
            ) : (
              <div className="read-error" role="alert">
                Couldn’t open browser storage.
                <Button onClick={() => setOpened(null)}>
                  Retry
                </Button>
              </div>
            )}
          </main>
        </>
      ) : (
        <>
          <StaleBanner page={route.page} />
          {(route.color || route.page === 'games') && !opened.persistent && (
            <div className="temporary-banner" role="alert">
              <strong>Temporary session.</strong> Changes disappear on reload or close. Create a backup in Your data.
            </div>
          )}
          {route.page === 'data' ? (
            <DataPage />
          ) : route.page === 'games' ? (
            <GamesPage key={[route.color, route.id].join('/')} route={route} />
          ) : !route.color ? (
            <LibraryPage tool={route.page} />
          ) : route.page === 'practice' ? (
            <PracticePage key={[route.color, route.id].join('/')} color={route.color} id={route.id} />
          ) : (
            <ReducePage key={[route.color, route.id, route.editPractice].join('/')}
              color={route.color} id={route.id} editPractice={route.editPractice} />
          )}
        </>
      )}
      <DialogHost />
    </Theme>
  )
}
