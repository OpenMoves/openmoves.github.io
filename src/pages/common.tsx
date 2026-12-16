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
}: {
  page: Page
  title: string
  progress: number | null
  error: string | null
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
              <a className="btn" href={routeHref({ page, color: null })}>
                ← Back
              </a>
            </>
          ) : (
            <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round((progress ?? 0) * 100)}>
              <div style={{ width: `${(progress ?? 0) * 100}%` }} />
            </div>
          )}
        </section>
      </main>
      <Footer />
    </div>
  )
}

/** Warns when the browser keeps nothing between visits (some private windows). */
export function StorageNote() {
  if (store().persistent) return null
  return (
    <p className="warn">
      Browser storage is unavailable. Back up your files and progress before closing this tab.
    </p>
  )
}
