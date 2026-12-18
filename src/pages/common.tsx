import { Button } from '@mantine/core'
import { useEffect, useState, type ReactNode } from 'react'
import type { Color } from '../pgn/types'
import { navigate, routeHref, type Page } from '../router'
import { currentStore, store } from '../storage/slots'
import { AppHeader, Footer } from '../ui/Chrome'
import { sideName } from '../ui/format'
import { ProgressBar } from '../ui/ProgressBar'
import type { Opened } from './actions'

export function useTitle(title: string): void {
  useEffect(() => {
    document.title = title
  }, [title])
}

/** Shown while a slot's file is read (big files take a few seconds), or when it can't be. */
export function LoadingScreen({ page, title, progress, error, retry }: {
  page: Page
  title: string
  progress: number | null
  error: string | null
  retry(): void
}) {
  return (
    <div className="start">
      <AppHeader page={page} />
      <main className="start-main">
        <section className="card loading-card" aria-live="polite">
          <h2>{error ? 'Couldn’t open this repertoire' : `${title}…`}</h2>
          {error ? (
            <>
              <p className="error">{error}</p>
              <div className="row-actions">
                <Button variant="filled" onClick={retry}>
                  Retry
                </Button>
                <Button component="a" href={routeHref({ page, color: null })}>
                  ← Back
                </Button>
              </div>
            </>
          ) : (
            <ProgressBar label={title} value={Math.round((progress ?? 0) * 100)} max={100} />
          )}
        </section>
      </main>
      <Footer />
    </div>
  )
}

/**
 * Reads a repertoire's file with `open`, then shows it with `children`. Give it a `key`: it opens
 * only once. Without the file, it goes `home` (by default, the page's list of repertoires).
 */
export function OpenRepertoire<T extends object>({ page, color, home = page, title, open, children }: {
  page: Page
  color: Color
  home?: Page
  title(opened: T | null): string
  open(progress: (f: number) => void): Promise<Opened<T>>
  children(opened: T): ReactNode
}) {
  const [opened, setOpened] = useState<T | null>(null)
  const [progress, setProgress] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useTitle('OpenMoves · ' + title(opened))

  useEffect(() => {
    if (!currentStore()) return
    let alive = true
    open((f) => alive && setProgress(f))
      .then((r) => {
        if (!alive) return
        if (!r) navigate({ page: home, color: null }, { replace: true })
        else if ('error' in r) setError(r.error)
        else setOpened(r)
      })
      .catch((e: unknown) => alive && setError((e instanceof Error && e.message) || 'Couldn’t read browser storage.'))
    return () => {
      alive = false
    }
  }, [attempt])

  if (opened) return children(opened)
  return (
    <LoadingScreen page={page} title={`Loading ${sideName(color)} repertoire`} progress={progress} error={error}
      retry={() => {
        setProgress(null)
        setError(null)
        setAttempt((n) => n + 1)
      }} />
  )
}

/** Backups live on the Your data page; this keeps a short way there on the start pages. */
export function StorageNote() {
  const persistent = store().persistent
  const yourData = <a href={routeHref({ page: 'data', color: null })}>Your data</a>
  return (
    <div className={persistent ? 'storage-note' : 'storage-note warn'} role={persistent ? undefined : 'alert'}>
      <p>
        {persistent ? (
          <>Saved only in this browser. Back up in {yourData}.</>
        ) : (
          <>
            <strong>Temporary session.</strong> Files and progress disappear on reload or close. Create a backup in{' '}
            {yourData} now.
          </>
        )}
      </p>
    </div>
  )
}
