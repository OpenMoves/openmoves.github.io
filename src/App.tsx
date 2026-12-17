import { useEffect, useState } from 'react'
import { GamesPage } from './pages/GamesPage'
import { PracticePage } from './pages/PracticePage'
import { ReducePage } from './pages/ReducePage'
import { useRoute } from './router'
import { initStorage, store } from './storage/slots'
import { AppHeader } from './ui/Chrome'
import { DialogHost } from './ui/dialogs'
import { PieceSprite } from './ui/Logo'

export function App() {
  const route = useRoute()
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading')

  useEffect(() => {
    if (status !== 'loading') return
    let active = true
    void initStorage().then(
      () => active && setStatus('ready'),
      () => active && setStatus('failed'),
    )
    return () => {
      active = false
    }
  }, [status])

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [route.page, route.color, route.id, route.editPractice])

  return (
    <>
      <PieceSprite />
      {status !== 'ready' ? (
        <>
          <AppHeader page={route.page} />
          <main className="start-main">
            {status === 'loading' ? (
              <p role="status">Opening your repertoires…</p>
            ) : (
              <div className="read-error" role="alert">
                Couldn’t open browser storage.
                <button className="btn" onClick={() => setStatus('loading')}>
                  Retry
                </button>
              </div>
            )}
          </main>
        </>
      ) : (
        <>
          {(route.color || route.page === 'games') && !store().persistent && (
            <div className="temporary-banner" role="alert">
              <strong>Temporary session.</strong> Changes disappear on reload or close. Back up from All repertoires.
            </div>
          )}
          {route.page === 'games' ? (
            <GamesPage key={[route.color, route.id].join('/')} route={route} />
          ) : route.page === 'practice' ? (
            <PracticePage color={route.color} id={route.id} />
          ) : (
            <ReducePage color={route.color} id={route.id} editPractice={route.editPractice} />
          )}
        </>
      )}
      <DialogHost />
    </>
  )
}
