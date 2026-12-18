import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { extraAccount, readGameUsername, saveExtraAccount, saveGameUsername, type ExtraAccount } from '../storage/gameUsernames'
import { StaleDataError } from '../storage/kv'
import { preference, readWindow, remember, rememberWindow, windowKey } from '../storage/reviewPrefs'
import { store } from '../storage/slots'
import { confirm } from '../ui/dialogs'
import { localStamp, plural } from '../ui/format'
import { PartialSyncError, readAccount, removeAccount, syncAccount, type AccountHistory } from './accountHistory'
import { replacedElsewhere, SavedGamesChangedError } from './gameHistory'
import { GameDateRange } from './GameDateRange'
import { providers, validUsername, type Provider } from './gameSources'
import { fullWindow, historyBounds, reviewInterval, type ReviewWindow } from './reviewWindow'

interface Loaded {
  history: AccountHistory
  bounds: NonNullable<ReturnType<typeof historyBounds>>
  window: ReviewWindow
}

function full({ bounds, window: { dates, times } }: Loaded) {
  return dates.from === bounds.from && dates.to === bounds.to && times.from === '00:00' && times.to === '23:59'
}

function view(history: AccountHistory | null, previous?: Loaded | null): Loaded | null {
  const bounds = history && historyBounds(history)
  if (!history || !bounds) return null
  // Expand an untouched full range. A player's chosen interval stays fixed.
  const window = !previous ? readWindow(history.account, bounds)
    : full(previous) ? fullWindow(bounds) : previous.window
  return { history, bounds, window }
}

/** A load belongs to this tab, not to the Review page that started it. Leaving the page keeps it
 * running (it still saves when it ends), and opening the page again shows it, or how it ended.
 * Only Cancel or another username stops it. A reload still does: nothing of a first load is
 * saved before it ends, and an update keeps the games saved before it. One load per account. */
interface Run {
  controller: AbortController
  progress: string
  loaded: Loaded | null
  saved: Loaded | null
  /** Set when it ends. Kept for the next page if none was open then. */
  outcome?: { message: string; error: string; stale: boolean }
  /** The open page showing this load. */
  show?: (run: Run) => void
}

const runs = new Map<string, Run>()
const runKey = (provider: Provider, name: string) => provider + '/' + name.toLowerCase()

function update(run: Run, patch: Partial<Run>) {
  Object.assign(run, patch)
  run.show?.(run)
}

/**
 * One account row. Row 0 of each site is the one account shown by default, stored as before.
 * Rows 1 and up exist with Advanced → Several accounts per site; inactive ones (hidden or not
 * listed) read nothing and show no load, but a load they started goes on and saves.
 */
export function useAccount(provider: Provider, slot = 0, active = true) {
  const site = providers[provider]
  const extra = slot > 0
  const [username, setUsername] = useState(() => extra ? extraAccount(provider, slot - 1)?.username ?? '' : readGameUsername(provider))
  const [unsaved, setUnsaved] = useState(false)
  const [included, setIncluded] = useState(() => !!username &&
    (extra ? extraAccount(provider, slot - 1)?.included ?? true : preference(provider) !== 'off'))
  const row = useRef<ExtraAccount>({ username, included })
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const saved = useRef<Loaded | null>(null)
  const [reading, setReading] = useState(() => active && validUsername(username.trim()))
  const [progress, setProgress] = useState('')
  const [issueVersion, setIssueVersion] = useState(0)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  /** The error is that another tab restored or deleted the data: this tab can't save any more. */
  const [stale, setStale] = useState(false)
  const name = username.trim()
  const valid = validUsername(name)
  const busy = !!progress
  const account = { provider, username: name }
  const key = runKey(provider, name)
  // How this page shows a load as it goes and when it ends.
  const show = useRef((run: Run) => {
    saved.current = run.saved
    setLoaded(run.loaded)
    setProgress(run.outcome ? '' : run.progress)
    if (!run.outcome) return
    setMessage(run.outcome.message)
    setError(run.outcome.error)
    setStale(run.outcome.stale)
    setIssueVersion((version) => version + 1)
  }).current

  function keep(patch: Partial<ExtraAccount>) {
    row.current = { ...row.current, ...patch }
    void saveExtraAccount(provider, slot - 1, row.current, setUnsaved)
  }

  function include(on: boolean) {
    setIncluded(on)
    if (extra) keep({ included: on })
    else remember(provider, on ? null : 'off')
  }

  function edit(value: string) {
    const next = value.trim()
    if (!next || validUsername(next)) {
      if (extra) keep({ username: next })
      else void saveGameUsername(provider, next, setUnsaved)
    }
    if (next !== name) {
      const run = runs.get(key)
      // Only the row showing a load stops it: another row may list the same account.
      if (run && !run.outcome && run.show === show) {
        runs.delete(key)
        run.show = undefined
        run.controller.abort()
        setProgress('')
      }
      saved.current = null
      setLoaded(null)
      setReading(!!next && validUsername(next))
      setError('')
      setStale(false)
      setMessage('')
      if (!name && next) include(true)
    }
    setUsername(value)
  }

  // Leaving the page never stops a load: the page only stops showing it.
  useEffect(() => () => {
    for (const run of runs.values()) if (run.show === show) run.show = undefined
  }, [show])

  // Changing the username reads only the corresponding local cache.
  useEffect(() => {
    if (!valid || !active) return
    const run = runs.get(key)
    if (run && !run.outcome) {
      setReading(false)
      // Another row lists the same account and shows this load.
      if (run.show && run.show !== show) return
      // Started before this page opened: show it as it goes. Leaving again doesn't stop it.
      run.show = show
      setReading(false)
      show(run)
      return () => {
        if (run.show === show) run.show = undefined
      }
    }
    // A load this row stopped showing (Advanced turned off) may have ended meanwhile.
    setProgress('')
    if (run?.outcome) {
      // It ended while the page was closed: say how, over the saved games read below.
      runs.delete(key)
      setMessage(run.outcome.message)
      setError(run.outcome.error)
      setStale(run.outcome.stale)
      setIssueVersion((version) => version + 1)
    }
    let current = true
    setReading(true)
    const timer = setTimeout(() => {
      void readAccount(store(), { provider, username: name }).then((history) => {
        if (current) {
          saved.current = view(history)
          setLoaded(saved.current)
        }
      }).catch((err: Error) => {
        if (current) setError(err.message)
      }).finally(() => {
        if (current) setReading(false)
      })
    }, 120)
    return () => {
      current = false
      clearTimeout(timer)
    }
  }, [name, provider, valid, active])

  async function load(recheckAll = false) {
    if (runs.has(key) || reading || !valid || !active) return
    setError('')
    setStale(false)
    setMessage('')
    // A previous unsaved preview is never a cursor or the base for a retry.
    const prior = saved.current
    // Keep the previous unsaved preview available if this retry fails.
    const fallback = prior ?? loaded
    const run: Run = { controller: new AbortController(), progress: 'Loading games…', loaded: prior ? loaded : null, saved: prior, show }
    runs.set(key, run)
    const set = (patch: Partial<Run>) => update(run, patch)
    const { signal } = run.controller
    const outcome = { message: '', error: '', stale: false }
    set({})
    const games = [...(prior?.history.games ?? [])]
    try {
      const result = await syncAccount(store(), account, signal, (text) => set({ progress: text }), recheckAll, batch => {
        if (signal.aborted) return
        for (const game of batch) games.push(game)
        const snapshot = { account, games: games.slice(), savedAt: 0, partial: '' }
        set({ loaded: view(snapshot, run.loaded) })
      })
      if (!result.games.length) {
        set({ loaded: fallback })
        outcome.message = (result.partial || 'No public games found on ' + site + '.') + (fallback ? ' Previous games kept.' : '')
      } else {
        const added = result.games.length - (prior?.history.games.length ?? 0)
        if (result.savedAt) run.saved = view(result, prior)
        set({ loaded: view(result, run.loaded) })
        if (prior && !result.partial) outcome.message = added > 0 ? plural(added, 'new game') : 'No new games returned.'
      }
    } catch (err) {
      // The scan stopped after saving its valid games. They are the new saved copy.
      // Its warning, shown with the Review notices, already names the reason.
      if (err instanceof PartialSyncError) {
        outcome.message = 'Loading stopped. Valid games saved.'
        run.saved = view(err.saved, prior)
        set({ loaded: view(err.saved, run.loaded) })
        return
      }
      const cancelled = signal.aborted
      // Another tab restored a backup or deleted all data: this tab saves nothing any more, and
      // the saved games it shows may be gone. Never call that a storage problem or "kept".
      const outdated = !cancelled && err instanceof StaleDataError
      const reason = cancelled ? 'Cancelled.'
        : outdated ? replacedElsewhere + ' Nothing was saved here. Reload this page to continue.'
          : err instanceof Error ? err.message : 'Couldn’t load games.'
      // Another tab's save or removal replaces this tab's copy: nothing earlier is "kept".
      const changed = err instanceof SavedGamesChangedError
      const kept = fallback && !changed && !outdated && !reason.includes('unchanged') ? ' Previous games kept.' : ''
      if (cancelled) outcome.message = reason + kept
      else outcome.error = reason + kept
      outcome.stale = outdated
      if (changed) {
        // Show what the other tab saved (or that it removed them) rather than this tab's older copy.
        const latest = await readAccount(store(), account).catch(() => undefined)
        if (latest !== undefined) {
          run.saved = view(latest, prior)
          set({ loaded: run.saved })
          return
        }
      }
      // An unsuccessful update restores the committed result. An interrupted
      // first load can still be reviewed in this tab, with an explicit warning.
      const current = run.loaded
      set({ loaded: (() => {
        if (prior) {
          if (!current || full(current)) return prior
          const { dates, times } = current.window
          const interval = reviewInterval({ ...account, ...dates }, times, prior.bounds)
          return interval.error ? prior : { ...prior, window: current.window }
        }
        if (fallback) return fallback
        if (!current) return null
        return { ...current, history: { ...current.history, partial: 'Partial results were not saved.' } }
      })() })
    } finally {
      // An open page shows how it ended now; otherwise the next one does.
      if (runs.get(key) === run && run.show) runs.delete(key)
      set({ outcome, progress: '' })
    }
  }

  async function remove() {
    if (busy || reading || !valid) return
    if (!await confirm({
      title: 'Remove saved games?',
      body: <p>Remove {name}’s {site} games from this browser? Repertoires and progress stay intact.</p>,
      ok: 'Remove',
      danger: true,
    })) return
    try {
      await removeAccount(store(), account)
      remember(windowKey(account), null)
      saved.current = null
      setLoaded(null)
      setError('')
      setStale(false)
      setMessage('Saved games removed.')
    } catch (err) {
      const outdated = err instanceof StaleDataError
      setError(outdated ? replacedElsewhere + ' Nothing was removed here. Reload this page to continue.' : 'Couldn’t remove saved games.')
      setStale(outdated)
    }
  }

  function change(patch: Partial<ReviewWindow>) {
    const next = (current: Loaded | null) => current && { ...current, window: { ...current.window, ...patch } }
    const run = runs.get(key)
    if (run && !run.outcome) update(run, { loaded: next(run.loaded) })
    else setLoaded(next)
  }

  useEffect(() => {
    if (loaded?.history.savedAt) {
      saved.current = loaded
      rememberWindow(loaded.history.account, loaded.bounds, loaded.window)
    }
  }, [loaded])

  const selection = useMemo(() => {
    if (!loaded) return null
    const { history, bounds, window } = loaded
    const query = { ...history.account, ...window.dates }
    const interval = reviewInterval(query, window.times, bounds)
    // An expanding full window is a single filter across live batches.
    const source = { account: history.account, games: history.games, live: !history.savedAt && !history.partial,
      start: full(loaded) ? 0 : interval.start, end: full(loaded) ? Infinity : interval.end }
    return { query, ...interval, source }
  }, [loaded])
  return {
    site, provider, slot, included, username, edit, include, valid, unsaved, reading, busy, progress,
    loaded, selection, change, load, remove, error, stale, message, issueVersion, cancel: () => runs.get(key)?.controller.abort(),
  }
}

/** number: the row's place among its site's rows, when there are several (from 1). duplicate: an
 * earlier row lists the same account and decides for it. onRemove: takes the row off the list. */
export function GameAccount({ state, number, duplicate = false, onRemove, autoFocus }: {
  state: ReturnType<typeof useAccount>; number?: number; duplicate?: boolean; onRemove?(): void; autoFocus?: boolean
}) {
  const { site, provider, username, included, loaded, busy, reading, valid, progress } = state
  const history = duplicate ? undefined : loaded?.history
  const saved = !!history?.savedAt
  // The first row keeps the plain names it has with one account per site.
  const which = number && number > 1 ? ', account ' + number : ''
  return (
    <section className="card account-card" data-provider={provider} data-slot={state.slot || undefined}
      aria-label={site + ' games' + which}>
      <div className="game-summary">
        <label className="check">
          <input type="checkbox" checked={included && !duplicate} disabled={duplicate}
            onChange={(e) => state.include(e.target.checked)} />
          {site}{number ? <span className="muted account-number"> {number}</span> : null}
        </label>
        {history ? <span className="small muted">{plural(history.games.length, 'game')}{saved ? ' saved' : busy ? ' so far' : ' unsaved'}</span>
          : included && valid && !duplicate && !reading && !busy && !state.message && !state.error &&
            <span className="small muted">Not loaded</span>}
        {onRemove && (
          <button type="button" className="btn small account-remove" disabled={busy}
            aria-label={'Remove ' + site + ' account ' + number + ' from the list'} onClick={onRemove}>
            Remove
          </button>
        )}
      </div>
      <form className="account-name" data-single={duplicate || undefined}
        onSubmit={(e) => { e.preventDefault(); if (!busy && !duplicate) void state.load() }}>
        <input
          aria-label={site + ' username' + which} placeholder="Username" value={username}
          spellCheck={false} autoCapitalize="none" autoComplete="off" disabled={busy} autoFocus={autoFocus}
          onChange={(e) => state.edit(e.target.value)}
        />
        {duplicate ? null : busy ? (
          <button key="cancel" className="btn small" type="button" disabled={progress === 'Saving games…'}
            onClick={(e) => {
              // Cancelling can finish synchronously. Never submit the newly restored form.
              e.preventDefault()
              state.cancel()
            }}>
            Cancel
          </button>
        ) : (
          <button key="load" type="submit" className={'btn small' + (saved ? '' : ' primary')} disabled={reading || !valid}>
            {saved ? 'Update games' : 'Load all games'}
          </button>
        )}
      </form>
      {state.unsaved && <span className="warn small">Username change only lasts in this tab.</span>}
      {!!username.trim() && !valid && <span role="alert" className="error">Use letters, digits, underscores or hyphens.</span>}
      {duplicate && <span className="small muted">Already listed above. That row’s checkbox counts it once.</span>}
      {!duplicate && <AccountDetails state={state} saved={saved} />}
    </section>
  )
}

/** The dates that count, as "Jan 7 – Feb 29, 2024". Game times are UTC. */
function rangeText({ dates, times }: ReviewWindow) {
  const fullDays = times.from === '00:00' && times.to === '23:59'
  const at = (day: string, time: string) => new Date(`${day}T${fullDays ? '00:00' : time}:00Z`)
  const start = at(dates.from, times.from)
  const end = at(dates.to, times.to)
  // While a date is being typed it can be empty, or after the other one.
  if (!(start <= end)) return `${dates.from || '…'} – ${dates.to || '…'}`
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC',
    ...(!fullDays && { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
  }).formatRange(start, end)
}

function AccountDetails({ state, saved }: { state: ReturnType<typeof useAccount>; saved: boolean }) {
  const { provider, included, loaded, selection, busy, reading, valid, progress } = state
  const history = loaded?.history
  // One panel opens below the row: the dates that count, or the saved games' options.
  const [open, setOpen] = useState<'dates' | 'manage' | null>(null)
  const panel = useId()
  const manage = (saved || (!!state.error && valid)) && !busy
  const toggle = (which: 'dates' | 'manage') => ({
    'aria-expanded': open === which,
    'aria-controls': open === which ? panel : undefined,
    onClick: () => setOpen(open === which ? null : which),
  })
  const remove = <button type="button" className="link small" onClick={state.remove}>Remove saved games</button>
  return (
    <>
      {(reading || progress || state.message) && (
        <span role="status" className="small">{reading ? 'Reading saved games…' : progress || state.message}</span>
      )}
      {state.error && (included
        // After a restore or deletion elsewhere, the saved games shown here may no longer exist.
        ? <span className="small error">{state.stale ? 'Not saved · Reload this page' : saved ? 'Update failed · Saved games kept' : 'Load failed'}</span>
        : <details className="small error"><summary>{state.stale ? 'Not saved' : 'Load failed'}</summary>{state.error}</details>)}
      {/* Saved games that can't be read can still be removed. */}
      {manage && !loaded && remove}
      {loaded && selection && (
        <div className="account-tools">
          <button type="button" className="date-field" title="Choose which dates count"
            aria-label={'Dates: ' + rangeText(loaded.window)} {...toggle('dates')}>
            <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">
              <rect x="2" y="3" width="12" height="11" rx="2" fill="none" stroke="currentColor" strokeWidth="1.4" />
              <path d="M2 6.5h12M5.5 1.75v2.5M10.5 1.75v2.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
            <span>{rangeText(loaded.window)}</span>
            <svg className="date-chevron" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
              <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </button>
          {manage && (
            <button type="button" className="btn small account-more" title="Manage saved games"
              aria-label="Manage saved games" {...toggle('manage')}>
              ⋯
            </button>
          )}
        </div>
      )}
      {loaded && selection && open === 'dates' && (
        <div className="account-window" id={panel}>
          <GameDateRange
            query={selection.query}
            bounds={loaded.bounds}
            range={selection.range}
            disabled={false}
            times={loaded.window.times}
            onChange={({ from, to }) => state.change({ dates: { from, to } })}
            onTime={(times) => state.change({ times })}
          />
        </div>
      )}
      {loaded && manage && open === 'manage' && (
        <div className="account-manage" id={panel}>
          {saved && history && (
            <>
              <p className="small muted">
                Saved {localStamp(history.savedAt)}.{' '}
                {provider === 'lichess'
                  ? 'Updates revisit unfinished games. For older corrections, recheck all public games.'
                  : 'Archives can be delayed. Recheck all months for older corrections.'}
              </p>
              <button type="button" className="btn small" onClick={() => void state.load(true)}>Recheck all history</button>
            </>
          )}
          {remove}
        </div>
      )}
      {selection?.error && !selection.range.error && <span role="alert" className="error">{selection.error}</span>}
    </>
  )
}
