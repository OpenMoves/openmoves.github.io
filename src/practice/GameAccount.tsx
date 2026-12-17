import { useEffect, useMemo, useRef, useState } from 'react'
import { readGameUsername, saveGameUsername } from '../storage/gameUsernames'
import { preference, readWindow, remember, rememberWindow, windowKey } from '../storage/reviewPrefs'
import { store } from '../storage/slots'
import { confirm } from '../ui/dialogs'
import { plural } from '../ui/format'
import { readAccount, removeAccount, syncAccount, type AccountHistory } from './accountHistory'
import { GameDateRange } from './GameDateRange'
import { providers, type Provider } from './gameSources'
import { historyBounds, reviewInterval, type ReviewWindow } from './reviewWindow'

interface Loaded {
  history: AccountHistory
  bounds: NonNullable<ReturnType<typeof historyBounds>>
  window: ReviewWindow
}

function view(history: AccountHistory | null): Loaded | null {
  const bounds = history && historyBounds(history)
  return history && bounds ? { history, bounds, window: readWindow(history.account, bounds) } : null
}

export function useAccount(provider: Provider) {
  const site = providers[provider]
  const [username, setUsername] = useState(() => readGameUsername(provider))
  const [unsaved, setUnsaved] = useState(false)
  const [included, setIncluded] = useState(() => !!username && preference(provider) !== 'off')
  const [loaded, setLoaded] = useState<Loaded | null>(null)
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
    if (!next || /^[a-z0-9_-]+$/i.test(next)) setUnsaved(!saveGameUsername(provider, next))
    if (next !== name) {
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
      void readAccount(store(), { provider, username: name }).then((saved) => {
        if (active) setLoaded(view(saved))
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
    try {
      const result = await syncAccount(store(), account, controller.signal, (text) => {
        if (task.current === controller) setProgress(text)
      }, recheckAll)
      if (task.current !== controller) return
      if (!result.games.length) {
        setMessage(result.partial || 'No public games found on ' + site + '.')
      } else {
        const added = result.games.length - (loaded?.history.games.length ?? 0)
        setLoaded(view(result))
        if (loaded && !result.partial) setMessage(added > 0 ? plural(added, 'new game') : 'No new games returned.')
      }
    } catch (err) {
      if (task.current !== controller) return
      if (controller.signal.aborted) setMessage('Cancelled.' + (loaded ? ' Previous games kept.' : ''))
      else setError(err instanceof Error ? err.message : 'Couldn’t load games.')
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
    if (loaded) rememberWindow(loaded.history.account, loaded.bounds, loaded.window)
  }, [loaded])

  const selection = useMemo(() => {
    if (!loaded) return null
    const { history, bounds, window } = loaded
    const query = { ...history.account, ...window.dates }
    const interval = reviewInterval(query, window.times, bounds)
    const source = { account: history.account, games: history.games, start: interval.start, end: interval.end }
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
        {history && <span className="small muted">{plural(history.games.length, 'game')}{saved && ' saved'}</span>}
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
            disabled={busy}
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
