import { useEffect, useMemo, useRef, useState } from 'react'
import { readGameUsername, saveGameUsername } from '../storage/gameUsernames'
import { preference, readWindow, remember, rememberWindow, windowKey } from '../storage/reviewPrefs'
import { store } from '../storage/slots'
import { confirm } from '../ui/dialogs'
import { plural } from '../ui/format'
import { readAccount, removeAccount, syncAccount, type AccountHistory } from './accountHistory'
import { GameDateRange } from './GameDateRange'
import { providers, type Provider } from './gameSources'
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

export function useAccount(provider: Provider) {
  const site = providers[provider]
  const [username, setUsername] = useState(() => readGameUsername(provider))
  const [unsaved, setUnsaved] = useState(false)
  const [included, setIncluded] = useState(() => !!username && preference(provider) !== 'off')
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const saved = useRef<Loaded | null>(null)
  const [reading, setReading] = useState(() => /^[a-z0-9_-]+$/i.test(username.trim()))
  const [progress, setProgress] = useState('')
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const task = useRef<AbortController | null>(null)
  const name = username.trim()
  const valid = /^[a-z0-9_-]+$/i.test(name)
  const busy = !!progress
  const account = { provider, username: name }

  function include(on: boolean) {
    setIncluded(on)
    remember(provider, on ? null : 'off')
  }

  function edit(value: string) {
    const next = value.trim()
    if (!next || /^[a-z0-9_-]+$/i.test(next)) void saveGameUsername(provider, next, setUnsaved)
    if (next !== name) {
      saved.current = null
      setLoaded(null)
      setReading(!!next && /^[a-z0-9_-]+$/i.test(next))
      setError('')
      setMessage('')
      if (!name && next) include(true)
    }
    setUsername(value)
  }

  // Changing the username reads only the corresponding local cache.
  useEffect(() => {
    if (!valid) return
    let active = true
    const timer = setTimeout(() => {
      void readAccount(store(), { provider, username: name }).then((history) => {
        if (active) {
          saved.current = view(history)
          setLoaded(saved.current)
        }
      }).catch((err: Error) => {
        if (active) setError(err.message)
      }).finally(() => {
        if (active) setReading(false)
      })
    }, 120)
    return () => {
      active = false
      clearTimeout(timer)
      task.current?.abort()
      task.current = null
    }
  }, [name, provider, valid])

  async function load(recheckAll = false) {
    if (task.current || reading || !valid) return
    setError('')
    setMessage('')
    const controller = new AbortController()
    task.current = controller
    setProgress('Loading games…')
    // A previous unsaved preview is never a cursor or the base for a retry.
    const prior = saved.current
    if (!loaded?.history.savedAt) setLoaded(prior)
    const games = [...(prior?.history.games ?? [])]
    try {
      const result = await syncAccount(store(), account, controller.signal, (text) => {
        if (task.current === controller) setProgress(text)
      }, recheckAll, batch => {
        if (task.current !== controller || controller.signal.aborted) return
        for (const game of batch) games.push(game)
        const snapshot = { account, games: games.slice(), savedAt: 0, partial: '' }
        setLoaded(current => view(snapshot, current))
      })
      if (task.current !== controller) return
      if (!result.games.length) {
        setMessage(result.partial || 'No public games found on ' + site + '.')
      } else {
        const added = result.games.length - (prior?.history.games.length ?? 0)
        if (result.savedAt) saved.current = view(result, prior)
        setLoaded(current => view(result, current))
        if (prior && !result.partial) setMessage(added > 0 ? plural(added, 'new game') : 'No new games returned.')
      }
    } catch (err) {
      if (task.current !== controller) return
      const cancelled = controller.signal.aborted
      const reason = cancelled ? 'Cancelled.' : err instanceof Error ? err.message : 'Couldn’t load games.'
      if (cancelled) setMessage(reason + (prior ? ' Previous games kept.' : ''))
      else setError(reason)
      // An unsuccessful update restores the committed result. An interrupted
      // first load can still be reviewed in this tab, with an explicit warning.
      setLoaded(current => {
        if (prior) {
          if (!current || full(current)) return prior
          const { dates, times } = current.window
          const interval = reviewInterval({ ...account, ...dates }, times, prior.bounds)
          return interval.error ? prior : { ...prior, window: current.window }
        }
        if (!current) return null
        return { ...current, history: { ...current.history, partial: reason + ' Partial results were not saved.' } }
      })
    } finally {
      if (task.current === controller) {
        task.current = null
        setProgress('')
      }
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
      setMessage('Saved games removed.')
    } catch {
      setError('Couldn’t remove saved games.')
    }
  }

  function change(patch: Partial<ReviewWindow>) {
    setLoaded((current) => current && { ...current, window: { ...current.window, ...patch } })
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
    site, provider, included, username, edit, include, valid, unsaved, reading, busy, progress,
    loaded, selection, change, load, remove, error, message, cancel: () => task.current?.abort(),
  }
}

export function GameAccount({ state }: { state: ReturnType<typeof useAccount> }) {
  const { site, provider, username, included, loaded, selection, busy, reading, valid, progress } = state
  const history = loaded?.history
  const saved = !!history?.savedAt
  const dates = loaded?.window.dates
  const times = loaded?.window.times
  const fullDays = times?.from === '00:00' && times?.to === '23:59'
  return (
    <section className="card account-card" data-provider={provider} aria-label={site + ' games'}>
      <div className="game-summary">
        <label className="check">
          <input type="checkbox" checked={included} onChange={(e) => state.include(e.target.checked)} />
          {site}
        </label>
        {history && <span className="small muted">{plural(history.games.length, 'game')}{saved ? ' saved' : busy ? ' so far' : ' unsaved'}</span>}
      </div>
      <form className="account-name" onSubmit={(e) => { e.preventDefault(); if (!busy) void state.load() }}>
        <input
          aria-label={site + ' username'} placeholder="Username" value={username}
          spellCheck={false} autoCapitalize="none" autoComplete="off" disabled={busy}
          onChange={(e) => state.edit(e.target.value)}
        />
        {busy ? (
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
      {(reading || progress || state.message) && (
        <span role="status" className="small">{reading ? 'Reading saved games…' : progress || state.message}</span>
      )}
      {state.error && <span role="alert" className="error">{state.error}</span>}
      {history?.partial && <span className="warn small">{history.partial}</span>}
      {loaded && selection && dates && times && (
        <details className="account-window">
          <summary>
            {dates.from}{!fullDays && ' ' + times.from} – {dates.to}{!fullDays && ' ' + times.to} UTC
          </summary>
          <GameDateRange
            query={selection.query}
            bounds={loaded.bounds}
            range={selection.range}
            disabled={false}
            times={times}
            onChange={({ from, to }) => state.change({ dates: { from, to } })}
            onTime={(times) => state.change({ times })}
          />
          {saved && <p className="muted small">Saved {new Date(history.savedAt).toLocaleString()}</p>}
        </details>
      )}
      {selection?.error && !selection.range.error && <span role="alert" className="error">{selection.error}</span>}
      {(saved || (state.error && valid)) && !busy && (
        <details className="account-manage">
          <summary>Manage saved games</summary>
          {saved && (
            <>
              <p className="small muted">
                {provider === 'lichess'
                  ? 'Updates revisit unfinished games. For older corrections, recheck all public games.'
                  : 'Archives can be delayed. Recheck all months for older corrections.'}
              </p>
              <button type="button" className="btn small" onClick={() => void state.load(true)}>Recheck all history</button>
            </>
          )}
          <button type="button" className="link small" onClick={state.remove}>Remove saved games</button>
        </details>
      )}
    </section>
  )
}
