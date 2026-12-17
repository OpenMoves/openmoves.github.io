// Your data: what OpenMoves has saved in this browser, backups, and deleting all of it.
// Reached from a small link beside the tools, so the everyday pages stay uncluttered.

import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode, type RefObject } from 'react'
import { providers } from '../practice/gameSources'
import { routeHref, type Page } from '../router'
import {
  BackupError,
  backupFileName,
  backupIsEmpty,
  backupParts,
  describeBackup,
  makeBackup,
  parseBackup,
  restoreBackup,
  summarizeBackup,
  type CheckedBackup,
} from '../storage/backup'
import type { StaleState } from '../storage/generation'
import { readInventory, type Inventory } from '../storage/inventory'
import { browserLocalStore } from '../storage/registry'
import { deleteAllData, type DeleteReport } from '../storage/reset'
import { storageGuard, store } from '../storage/slots'
import { AppHeader, Footer } from '../ui/Chrome'
import { downloadBlob } from '../ui/download'
import { plural, repertoireName } from '../ui/format'
import { useTitle } from './common'
import './data.css'

// ---- this tab and the others ----------------------------------------------------------

export function useStale(): StaleState | null {
  const guard = storageGuard()
  return useSyncExternalStore(guard.subscribe, guard.stale)
}

/** Shown on every page once another tab has restored or deleted the data. */
export function StaleBanner({ page }: { page: Page }) {
  const stale = useStale()
  // The Your data page explains its own results.
  if (!stale || (stale.here && page === 'data')) return null
  const what = stale.here
    ? 'Your OpenMoves data was replaced or deleted.'
    : stale.reason === 'deleted'
      ? 'OpenMoves data was deleted in another tab.'
      : stale.reason === 'restored'
        ? 'A backup was restored in another tab.'
        : 'OpenMoves data was replaced in another tab.'
  return (
    <div className="stale-banner" role="alert">
      <span>
        <strong>{what}</strong> This page is out of date and won’t save changes.
      </span>
      <button className="btn small" onClick={() => location.reload()}>
        Reload
      </button>
    </div>
  )
}

// ---- results that survive the reload ---------------------------------------------------

type Notice = { kind: 'deleted' } | { kind: 'restored'; skipped: number; prefsNotRestored: number }
const NOTICE = 'openmovesData'

function readNotice(): Notice | null {
  const state: unknown = history.state
  const notice = state && typeof state === 'object' ? (state as Record<string, unknown>)[NOTICE] : null
  return notice && typeof notice === 'object' && 'kind' in notice ? (notice as Notice) : null
}

function clearNotice() {
  const state: unknown = history.state
  if (!state || typeof state !== 'object' || !(NOTICE in state)) return
  const rest: Record<string, unknown> = { ...state }
  delete rest[NOTICE]
  history.replaceState(Object.keys(rest).length ? rest : null, '')
}

/** Starts every view again from the new data, then reports on this page. */
function reloadWith(notice: Notice, owner: RefObject<HTMLElement | null>) {
  // Browser Back can leave a busy dialog while the transaction commits.
  // Never drag the user out of the page they reached in the meantime.
  if (!owner.current?.isConnected || location.hash !== routeHref({ page: 'data', color: null })) return
  try {
    history.replaceState({ ...(history.state ?? {}), [NOTICE]: notice }, '', routeHref({ page: 'data', color: null }))
  } catch {
    // The reload alone is enough.
  }
  location.reload()
}

function noticeText(notice: Notice): string {
  if (notice.kind === 'deleted') return browserLocalStore()
    ? 'All OpenMoves data was deleted from this browser.'
    : 'Accessible OpenMoves data was deleted. Preferences could not be checked.'
  const were = notice.skipped === 1 ? 'was' : 'were'
  const notes = [
    notice.skipped ? `${plural(notice.skipped, 'damaged or unrecognized item')} in the file ${were} left out.` : '',
    notice.prefsNotRestored ? 'This browser blocks preference storage, so preferences weren’t restored.' : '',
  ]
  return ['Backup restored.', ...notes].filter(Boolean).join(' ')
}

// ---- what is saved ---------------------------------------------------------------------

function names(list: string[], max = 4): string {
  const shown = list.slice(0, max).map(repertoireName).join(', ')
  return list.length > max ? `${shown} and ${list.length - max} more` : shown
}

function inventoryLines(inventory: Inventory): [label: string, detail: string][] {
  const lines: [string, string][] = []
  for (const tool of ['practice', 'reduce'] as const) {
    const items = inventory.repertoires.filter((r) => r.tool === tool)
    if (!items.length) continue
    const white = items.filter((r) => r.color === 'w').length
    const sides = [white && `${white} White`, items.length - white && `${items.length - white} Black`].filter(Boolean)
    const extra = tool === 'practice' ? ', with progress and settings' : ', with your review'
    const label = tool === 'practice' ? 'Practice' : 'Reduce'
    const count = `${plural(items.length, 'repertoire')} (${sides.join(', ')})`
    lines.push([label, `${count}${extra}: ${names(items.map((r) => r.name))}`])
  }
  if (inventory.games.length) {
    const accounts = inventory.games.map(
      ({ provider, username, games }) =>
        `${providers[provider]} · ${username}${games === null ? '' : ` (${plural(games, 'game')})`}`,
    )
    lines.push(['Saved games', accounts.join(', ')])
  }
  if (inventory.usernames.length) {
    const usernames = inventory.usernames.map(({ provider, username }) => `${providers[provider]} · ${username}`)
    lines.push(['Usernames', usernames.join(', ')])
  }
  const { defaults, engine, order, review } = inventory.settings
  const settings = [
    defaults && 'defaults for new repertoires',
    engine && 'Stockfish',
    order && 'Reduce order',
    review && 'review choices, encounter count and dates',
  ].filter((s): s is string => !!s)
  if (settings.length) lines.push(['Settings', settings.join(', ').replace(/^./, (c) => c.toUpperCase())])
  if (inventory.legacy) lines.push(['Older version', 'A review saved by the first version of OpenUp'])
  if (inventory.other) lines.push(['Other', `${plural(inventory.other, 'item')} this version doesn’t use`])
  return lines
}

type Loaded = Inventory | 'error' | null

function InventoryList({ inventory, empty }: { inventory: Loaded; empty: ReactNode }) {
  if (inventory === null) return <p className="muted">Checking what’s saved…</p>
  if (inventory === 'error') return <p className="error">Couldn’t list what’s saved in this browser.</p>
  const lines = inventoryLines(inventory)
  if (!lines.length) return <p className="muted">{empty}</p>
  return (
    <dl className="data-list">
      {lines.map(([label, detail]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{detail}</dd>
        </div>
      ))}
    </dl>
  )
}

function useInventory(): [Loaded, () => void] {
  const [inventory, setInventory] = useState<Loaded>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let active = true
    readInventory(store(), browserLocalStore()).then(
      (result) => active && setInventory(result),
      () => active && setInventory('error'),
    )
    return () => {
      active = false
    }
  }, [attempt])
  return [inventory, () => setAttempt((n) => n + 1)]
}

// ---- backup ----------------------------------------------------------------------------

function fileSize(bytes: number): string {
  if (bytes < 1024) return plural(bytes, 'byte')
  const units = ['KB', 'MB', 'GB']
  let n = bytes / 1024
  let unit = 0
  while (n >= 1024 && unit < units.length - 1) {
    n /= 1024
    unit++
  }
  return `${n.toLocaleString(undefined, { maximumFractionDigits: n < 10 ? 1 : 0 })} ${units[unit]}`
}

/** Downloads everything as one file. Null when nothing is saved. */
async function downloadBackup(): Promise<{ name: string; size: number } | null> {
  const backup = await makeBackup(store(), browserLocalStore())
  if (!await storageGuard().check()) throw new Error('Data changed. Reload before backing up.')
  if (backupIsEmpty(backup)) return null
  const blob = new Blob(backupParts(backup), { type: 'application/json' })
  const name = backupFileName(backup)
  downloadBlob(name, blob)
  return { name, size: blob.size }
}

function BackupButton({ primary = false, label = 'Create backup' }: { primary?: boolean; label?: string }) {
  const stale = useStale()
  const [status, setStatus] = useState<{ text: string; error?: boolean; busy?: boolean } | null>(null)
  const create = async () => {
    setStatus({ text: 'Creating backup…', busy: true })
    try {
      const file = await downloadBackup()
      setStatus({
        text: file ? `Created ${file.name} (${fileSize(file.size)}). Check your downloads.` : 'Nothing to back up yet.',
      })
    } catch {
      setStatus({ text: 'Couldn’t create a backup. Try again.', error: true })
    }
  }
  return (
    <div className="backup-control">
      <button className={primary ? 'btn primary' : 'btn'} disabled={status?.busy || !!stale} onClick={() => void create()}>
        {label}
      </button>
      <p className={status?.error ? 'error' : 'muted small'} aria-live="polite">
        {status?.text}
      </p>
    </div>
  )
}

// ---- dialogs ---------------------------------------------------------------------------

function Modal({
  title,
  describedBy,
  busy,
  onClose,
  focus,
  children,
}: {
  title: string
  describedBy?: string
  busy: boolean
  onClose(): void
  /** Receives focus when the dialog opens. */
  focus: RefObject<HTMLElement | null>
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  useEffect(() => {
    const dialog = ref.current!
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    if (!dialog.open) dialog.showModal()
    focus.current?.focus()
    return () => {
      if (dialog.open) dialog.close()
      opener?.focus()
    }
    // Opens once; later steps move focus themselves.
  }, [])
  return (
    <dialog
      ref={ref}
      className="dialog ask data-dialog"
      aria-labelledby={titleId}
      aria-describedby={describedBy}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
    >
      <div className="dialog-inner">
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </dialog>
  )
}

function RestoreDialog({ backup, onClose }: { backup: CheckedBackup; onClose(): void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cancel = useRef<HTMLButtonElement>(null)
  const effect = useId()
  const repertoires = describeBackup(backup)
  const { games, usernames, settings } = summarizeBackup(backup)
  const date = new Date(backup.exportedAt)

  const restore = async () => {
    setBusy(true)
    setError('')
    const guard = storageGuard()
    try {
      const report = await restoreBackup(guard.changes, browserLocalStore(), backup)
      guard.announce('restored')
      reloadWith({ kind: 'restored', skipped: backup.skipped.length, prefsNotRestored: report.prefsNotRestored }, cancel)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Couldn’t restore the backup. Nothing was changed.')
      setBusy(false)
    }
  }

  const contents = [
    ...repertoires.slice(0, 8),
    ...(repertoires.length > 8 ? [`and ${plural(repertoires.length - 8, 'more repertoire')}`] : []),
    ...(games.length ? [`Saved games: ${games.join(', ')}`] : []),
    ...(usernames.length ? [`Usernames: ${usernames.join(', ')}`] : []),
    ...(settings ? ['Settings'] : []),
  ]
  return (
    <Modal title="Restore this backup?" describedBy={effect} busy={busy} onClose={onClose} focus={cancel}>
      <div className="ask-body">
        <p>Created {Number.isNaN(date.getTime()) ? 'on an unknown date' : date.toLocaleString()}</p>
        {contents.length > 0 && (
          <ul className="ask-list">
            {contents.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        )}
        {backup.skipped.length > 0 && (
          <div className="warn">
            {plural(backup.skipped.length, 'item')} in this file can’t be restored and will be left out:{' '}
            {backup.skipped.slice(0, 4).join('; ')}
            {backup.skipped.length > 4 ? '; …' : ''}
          </div>
        )}
        <p id={effect}>
          {backup.scope === 'all' ? (
            <>
              <strong>This replaces everything OpenMoves saved in this browser.</strong> Saved games, usernames and
              settings that aren’t in this backup are removed.
            </>
          ) : (
            <>
              <strong>This replaces the repertoires, progress and settings in this browser.</strong> This older backup
              has no saved games or usernames, so the ones here stay.
            </>
          )}
        </p>
        <div className="data-callout">
          <p>To keep what’s here now, create a backup of it first.</p>
          <BackupButton label="Back up this browser first" />
        </div>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
      <footer className="dialog-foot">
        <button ref={cancel} className="btn" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button className="btn danger" disabled={busy} onClick={() => void restore()}>
          {busy ? 'Restoring…' : 'Restore backup'}
        </button>
      </footer>
    </Modal>
  )
}

type DeleteStep = 'warn' | 'confirm' | 'deleting' | 'failed' | 'partial'
const CONFIRM_WORD = 'delete'

function DeleteDialog({ onClose }: { onClose(): void }) {
  const [step, setStep] = useState<DeleteStep>('warn')
  const [inventory] = useInventory()
  const [typed, setTyped] = useState('')
  const [error, setError] = useState('')
  const [report, setReport] = useState<DeleteReport | null>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const retry = useRef<HTMLButtonElement>(null)
  const description = useId()
  const inputId = useId()
  const confirmed = typed.trim().toLowerCase() === CONFIRM_WORD
  const nothing = inventory !== null && inventory !== 'error' && inventory.total === 0

  useEffect(() => {
    if (step === 'warn') cancel.current?.focus()
    if (step === 'confirm') input.current?.focus()
    if (step === 'failed' || step === 'partial') retry.current?.focus()
  }, [step, nothing])

  const remove = async () => {
    if (!confirmed || (step !== 'confirm' && step !== 'failed')) return
    setStep('deleting')
    const guard = storageGuard()
    try {
      const result = await deleteAllData(guard.changes, browserLocalStore(), () => guard.announce('deleted'))
      if (result.verified && !result.remainingEntries.length && !result.remainingPrefs.length) {
        reloadWith({ kind: 'deleted' }, input)
        return
      }
      setReport(result)
      setStep('partial')
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'The browser refused the change.')
      setStep('failed')
    }
  }

  const titles: Record<DeleteStep, string> = {
    warn: nothing ? 'Nothing to delete' : 'Delete all OpenMoves data?',
    confirm: 'Confirm deletion',
    deleting: 'Deleting…',
    failed: 'Couldn’t delete your data',
    partial: 'Some data couldn’t be deleted',
  }
  const busy = step === 'deleting'
  let body: ReactNode
  let actions: ReactNode
  if (step === 'warn' && nothing) {
    body = <p id={description}>OpenMoves has nothing saved in this browser.</p>
    actions = (
      <button ref={cancel} className="btn" onClick={onClose}>
        Close
      </button>
    )
  } else if (step === 'warn') {
    body = (
      <>
        <p id={description}>
          <strong>This permanently deletes everything OpenMoves saved in this browser. It can’t be undone.</strong>
        </p>
        <p>What will be deleted:</p>
        <InventoryList inventory={inventory} empty="Everything OpenMoves saved in this browser." />
        <p>
          Downloaded backups and other websites’ data stay intact. Close tabs running older versions first to
          prevent them from saving old data again.
        </p>
        <div className="data-callout">
          <p>
            <strong>Download a backup first</strong> so that you can restore your data later.
          </p>
          <BackupButton />
        </div>
      </>
    )
    actions = (
      <>
        <button ref={cancel} className="btn" onClick={onClose}>
          Cancel
        </button>
        <button className="btn danger-outline" onClick={() => setStep('confirm')}>
          Continue
        </button>
      </>
    )
  } else if (step === 'confirm' || step === 'deleting') {
    body = (
      <form
        id={inputId + '-form'}
        className="data-confirm"
        onSubmit={(event) => {
          event.preventDefault()
          void remove()
        }}
      >
        <p id={description}>
          All repertoires, progress, Reduce reviews, saved games, usernames and settings will be deleted from this
          browser permanently.
        </p>
        <label htmlFor={inputId}>
          Type <strong>{CONFIRM_WORD}</strong> to confirm
        </label>
        <input
          ref={input}
          id={inputId}
          value={typed}
          disabled={busy}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(event) => setTyped(event.target.value)}
        />
        {busy && (
          <p className="muted" role="status">
            Deleting…
          </p>
        )}
      </form>
    )
    actions = (
      <>
        <button className="btn ghost" disabled={busy} onClick={() => { setTyped(''); setStep('warn') }}>
          Back
        </button>
        <button className="btn" disabled={busy} onClick={onClose}>
          Cancel
        </button>
        <button type="submit" form={inputId + '-form'} className="btn danger" disabled={!confirmed || busy}>
          Delete all data
        </button>
      </>
    )
  } else if (step === 'failed') {
    body = (
      <p id={description} role="alert">
        {error}
      </p>
    )
    actions = (
      <>
        <button className="btn" onClick={onClose}>
          Close
        </button>
        <button ref={retry} className="btn danger" onClick={() => void remove()}>
          Try again
        </button>
      </>
    )
  } else {
    const left = [...(report?.remainingEntries ?? []), ...(report?.remainingPrefs ?? [])]
    const listed = left.slice(0, 4).join(', ') + (left.length > 4 ? ', …' : '')
    body = (
      <div id={description} role="alert">
        <p>
          Deleted {plural(report?.entries ?? 0, 'saved item')} and {plural(report?.prefs ?? 0, 'preference')}.{' '}
          {left.length
            ? `${plural(left.length, 'item')} couldn’t be removed: ${listed}.`
            : 'The browser couldn’t confirm that nothing is left.'}
        </p>
        <p>Reload, then check this page again.</p>
      </div>
    )
    actions = (
      <>
        <button ref={retry} className="btn primary" onClick={() => location.reload()}>
          Reload
        </button>
      </>
    )
  }
  return (
    <Modal title={titles[step]} describedBy={description} busy={busy} onClose={onClose} focus={cancel}>
      <div className="ask-body">{body}</div>
      <footer className="dialog-foot">{actions}</footer>
    </Modal>
  )
}

// ---- the page --------------------------------------------------------------------------

export function DataPage() {
  useTitle('OpenMoves · Your data')
  const persistent = store().persistent
  const [notice] = useState(readNotice)
  const noticeRef = useRef<HTMLParagraphElement>(null)
  const [inventory, refresh] = useInventory()
  const stale = useStale()
  const [pending, setPending] = useState<CheckedBackup | null>(null)
  const [restoreError, setRestoreError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    clearNotice()
    if (notice) noticeRef.current?.focus()
  }, [notice])
  // Another tab deleted or restored: show what is there now.
  useEffect(() => {
    if (stale) {
      refresh()
      if (!stale.here) {
        setPending(null)
        setDeleting(false)
      }
    }
  }, [stale])

  const selection = useRef(0)
  const choose = async (file: File) => {
    const request = ++selection.current
    setRestoreError('')
    try {
      const text = await file.text()
      if (selection.current !== request || storageGuard().stale()) return
      setPending(parseBackup(text))
    } catch (e) {
      if (selection.current !== request || storageGuard().stale()) return
      setRestoreError(
        e instanceof BackupError ? e.message : 'Couldn’t read this file. Choose an OpenMoves backup (.json).',
      )
    }
  }

  return (
    <div className="start">
      <AppHeader page="data" />
      <main className="start-main data-page">
        <section className="hero">
          <h1>Your data</h1>
          <p>
            OpenMoves saves your repertoires, progress and settings in this browser only. There’s no account or online
            copy. A backup file keeps them safe and moves them to another browser or device.
          </p>
        </section>
        {stale?.here && !pending && !deleting && (
          <p className="warn" role="alert">
            Saved data changed. <button className="btn small" onClick={() => location.reload()}>Reload</button>
          </p>
        )}
        {notice && (
          <p className="data-notice" role="status" tabIndex={-1} ref={noticeRef}>
            {noticeText(notice)}
          </p>
        )}
        {!persistent && (
          <p className="warn" role="alert">
            <strong>Temporary session.</strong> This browser isn’t saving OpenMoves data, so everything here disappears
            when you reload or close the tab. Create a backup before you leave.
          </p>
        )}

        {!browserLocalStore() && (
          <p className="warn" role="alert">Preference storage is unavailable. Backups, restores and deletion can only include accessible data.</p>
        )}
        <section className="card data-card" aria-labelledby="data-saved">
          <h2 id="data-saved">Saved in this browser</h2>
          <InventoryList
            inventory={inventory}
            empty="Nothing yet. Repertoires, progress and settings appear here once you add a repertoire."
          />
        </section>

        <div className="data-actions">
          <section className="card data-card" aria-labelledby="data-backup">
            <h2 id="data-backup">Back up</h2>
            <p>Download everything above as one file: repertoires, progress, saved games, usernames and settings.</p>
            <BackupButton primary />
          </section>
          <section className="card data-card" aria-labelledby="data-restore">
            <h2 id="data-restore">Restore</h2>
            <p>Replace the data in this browser with a backup file. You’ll see what it contains first.</p>
            <button
              className="btn"
              disabled={!persistent || !!stale}
              aria-describedby={persistent ? undefined : 'restore-unavailable'}
              onClick={() => input.current?.click()}
            >
              Restore backup…
            </button>
            {!persistent && (
              <p id="restore-unavailable" className="muted small">
                Restoring needs browser storage, which this session doesn’t have.
              </p>
            )}
            {restoreError && (
              <p className="error" role="alert">
                {restoreError}
              </p>
            )}
            <input
              ref={input}
              type="file"
              accept=".json,application/json"
              hidden
              disabled={!persistent || !!stale}
              onChange={(event) => {
                const file = event.target.files?.[0]
                if (file) void choose(file)
                event.target.value = ''
              }}
            />
          </section>
        </div>

        <section className="card data-card data-danger" aria-labelledby="data-delete">
          <h2 id="data-delete">Delete all data</h2>
          <p>
            Permanently delete everything OpenMoves saved in this browser. Backup files you’ve downloaded aren’t
            affected.
          </p>
          {!persistent && <p className="muted small">Deletion needs access to saved data. Close this tab to discard temporary changes.</p>}
          <button className="btn danger-outline" disabled={!persistent || !!stale} onClick={() => { selection.current++; setDeleting(true) }}>
            Delete all data…
          </button>
        </section>
      </main>
      <Footer />
      {pending && <RestoreDialog backup={pending} onClose={() => setPending(null)} />}
      {deleting && <DeleteDialog onClose={() => setDeleting(false)} />}
    </div>
  )
}
