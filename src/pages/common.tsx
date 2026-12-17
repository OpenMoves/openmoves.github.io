import { useEffect } from 'react'
import type { Page } from '../router'
import { routeHref } from '../router'
import { store } from '../storage/slots'
import { AppHeader, Footer } from '../ui/Chrome'

export function useTitle(title: string): void {
  useEffect(() => {
    document.title = title
  }, [title])
}

/** Shown while a slot's file is read (big files take a few seconds), or when it can't be. */
export function LoadingScreen({
  page,
  title,
  progress,
  error,
  retry,
}: {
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
                <button className="btn primary" onClick={retry}>
                  Retry
                </button>
                <a className="btn" href={routeHref({ page, color: null })}>
                  ← Back
                </a>
              </div>
            </>
          ) : (
            <div
              className="progress"
              role="progressbar"
              aria-label={title}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress == null ? undefined : Math.round(progress * 100)}
            >
              <div style={{ width: `${(progress ?? 0) * 100}%` }} />
            </div>
          )}
        </section>
      </main>
      <Footer />
    </div>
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
          <>Files and progress stay in this browser only. Before clearing browser data or switching devices, back up in {yourData}.</>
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
