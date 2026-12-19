import { Button, Checkbox, TextInput } from '@mantine/core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { extraAccount, readGameUsername, saveExtraAccount, saveGameUsername, type ExtraAccount } from '../storage/gameUsernames'
import { StaleDataError } from '../storage/kv'
import { preference, readWindow, remember, rememberWindow, windowKey } from '../storage/reviewPrefs'
import { store } from '../storage/slots'
import { confirm } from '../ui/dialogs'
import { localStamp, plural } from '../ui/format'
import { readAccount, removeAccount, unreadableSave, type AccountHistory } from './accountHistory'
import { cancelLoad, loadGames, watchLoad, type Load, type Outcome } from './accountLoads'
import { replacedElsewhere } from './gameHistory'
import { GameDateRange } from './GameDateRange'
import { dateInterval, providers, validUsername, type GameDates, type Provider } from './gameSources'
import { historyBounds, lastDays, rangeOf } from './reviewWindow'

interface Loaded {
  history: AccountHistory
  bounds: NonNullable<ReturnType<typeof historyBounds>>
  /** The ones that count. */
  dates: GameDates
}

const full = ({ bounds, dates }: Loaded) => rangeOf(dates, bounds) === 0

function view(history: AccountHistory | null, previous?: Loaded | null): Loaded | null {
  const bounds = history && historyBounds(history)
  if (!history || !bounds) return null
  if (!previous) return { history, bounds, dates: readWindow(history.account, bounds) }
  // The whole history and its last days follow new games. Two dates of your own stay as they are.
  const days = rangeOf(previous.dates, previous.bounds)
  return { history, bounds, dates: days === undefined ? previous.dates : lastDays(days, bounds) }
}

const nothing: Outcome = { message: '', error: '', stale: false }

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
  const [reading, setReading] = useState(() => active && validUsername(username.trim()))
  const [progress, setProgress] = useState('')
  const [outcome, setOutcome] = useState(nothing)
  const name = username.trim()
  const valid = validUsername(name)
  const busy = !!progress
  const account = useMemo(() => ({ provider, username: name }), [provider, name])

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
      setLoaded(null)
      setReading(validUsername(next))
      setProgress('')
      setOutcome(nothing)
      if (!name && next) include(true)
    }
    setUsername(value)
  }

  // Shows the account's saved games, and any load of it as it goes. Leaving the page never stops one.
  useEffect(() => {
    if (!valid || !active) return
    let current = true
    let newer = false
    const show = ({ history, outcome, progress, quiet }: Load) => {
      if (history !== undefined) {
        newer = true
        setLoaded((previous) => view(history, previous))
        setReading(false)
      }
      setProgress(outcome || quiet ? '' : progress)
      if (outcome) setOutcome(outcome)
    }
    const unwatch = watchLoad(account, show)
    // While a name is typed, read only the one it ends with.
    const timer = setTimeout(() => {
      void readAccount(store(), account).then((history) => {
        if (current && !newer) setLoaded(view(history))
      }).catch((err: Error) => {
        if (current && !newer) setOutcome({ ...nothing, error: err.message })
      }).finally(() => {
        if (current) setReading(false)
      })
    }, 120)
    return () => {
      current = false
      clearTimeout(timer)
      unwatch()
    }
  }, [account, valid, active])

  function load(recheckAll = false) {
    if (busy || reading || !valid || !active) return
    setOutcome(nothing)
    void loadGames(account, { recheckAll })
  }

  async function remove() {
    if (busy || reading || !valid) return
    if (!await confirm({
      title: 'Erase saved games?',
      body: <p>Erase {name}’s {site} games from this browser? Repertoires and progress stay intact.</p>,
      ok: 'Erase',
      danger: true,
    })) return
    cancelLoad(account)
    try {
      await removeAccount(store(), account)
      remember(windowKey(account), null)
      setLoaded(null)
      setOutcome({ ...nothing, message: 'Saved games erased.' })
    } catch (err) {
      const stale = err instanceof StaleDataError
      setOutcome({ message: '', stale, error: stale ? replacedElsewhere + ' Nothing was erased here. Reload this page to continue.' : 'Couldn’t erase saved games.' })
    }
  }

  useEffect(() => {
    if (loaded?.history.savedAt) rememberWindow(loaded.history.account, loaded.bounds, loaded.dates)
  }, [loaded])

  const selection = useMemo(() => {
    if (!loaded) return null
    const { history, bounds, dates } = loaded
    const interval = dateInterval(dates, bounds)
    const error = 'error' in interval ? interval.error : ''
    const { start, end } = 'error' in interval ? { start: 0, end: 0 } : interval
    // An expanding full window is a single filter across live batches.
    const source = { account: history.account, games: history.games, live: !history.savedAt,
      start: full(loaded) ? 0 : start, end: full(loaded) ? Infinity : end }
    return { error, source }
  }, [loaded])
  return {
    site, provider, slot, included, username, edit, include, valid, unsaved, reading, busy, progress,
    loaded, selection, load, remove, ...outcome, cancel: () => cancelLoad(account),
    change: (dates: GameDates) => setLoaded((current) => current && { ...current, dates }),
  }
}

/** number: the row's place among its site's rows, when there are several (from 1). duplicate: an
 * earlier row lists the same account and decides for it. dates: choose which of its games count.
 * onRemove: takes the row off the list. */
export function GameAccount({ state, dates, number, duplicate = false, onRemove, autoFocus }: {
  state: ReturnType<typeof useAccount>; dates: boolean; number?: number; duplicate?: boolean; onRemove?(): void; autoFocus?: boolean
}) {
  const { site, provider, username, included, loaded, busy, reading, valid, progress } = state
  const history = duplicate ? undefined : loaded?.history
  const saved = !!history?.savedAt
  const complete = saved && history.complete
  const [manage, setManage] = useState(false)
  // The first row keeps the plain names it has with one account per site.
  const which = number && number > 1 ? ', account ' + number : ''
  return (
    <section className="card account-card" data-provider={provider} data-slot={state.slot || undefined}
      aria-label={site + ' games' + which}>
      <div className="game-summary">
        <Checkbox className="check" checked={included && !duplicate} disabled={duplicate}
          onChange={(e) => state.include(e.target.checked)}
          label={<>{site}{number ? <span className="muted account-number"> {number}</span> : null}</>} />
        {history ? (
          <span className="small muted account-games">
            {plural(history.games.length, 'game')}{complete ? '' : saved || busy ? ' so far' : ' unsaved'}
            {saved && !busy && (
              <Button size="xs" variant="subtle" title="Manage saved games" aria-label="Manage saved games" aria-expanded={manage}
                onClick={() => setManage(!manage)}>
                ⋯
              </Button>
            )}
          </span>
        ) : included && valid && !duplicate && !reading && !busy && !state.message && !state.error &&
            <span className="small muted">Not loaded</span>}
        {onRemove && (
          <Button size="sm" disabled={busy}
            aria-label={'Remove ' + site + ' account ' + number + ' from the list'} onClick={onRemove}>
            Remove
          </Button>
        )}
      </div>
      <form className="account-name" data-single={duplicate || undefined}
        onSubmit={(e) => { e.preventDefault(); if (!busy && !duplicate) state.load() }}>
        <TextInput size="sm"
          aria-label={site + ' username' + which} placeholder="Username" value={username}
          spellCheck={false} autoCapitalize="none" autoComplete="off" disabled={busy} autoFocus={autoFocus}
          onChange={(e) => state.edit(e.target.value)}
        />
        {duplicate ? null : busy ? (
          <Button key="cancel" size="sm" disabled={progress === 'Saving games…'}
            onClick={(e) => {
              // Cancelling can finish synchronously. Never submit the newly restored form.
              e.preventDefault()
              state.cancel()
            }}>
            Cancel
          </Button>
        ) : (
          <Button key="load" size="sm" type="submit" variant={complete ? 'default' : 'filled'} disabled={reading || !valid}>
            {complete ? 'Update games' : 'Load all games'}
          </Button>
        )}
      </form>
      {state.unsaved && <span className="warn small">Username change only lasts in this tab.</span>}
      {!!username.trim() && !valid && <span role="alert" className="error">Use letters, digits, underscores or hyphens.</span>}
      {duplicate && <span className="small muted">Already listed above. That row’s checkbox counts it once.</span>}
      {!duplicate && <AccountDetails state={state} dates={dates} saved={saved} manage={manage} />}
    </section>
  )
}

/** What is going on with the account's games, and which of them count. `manage`: the saved games' options are open. */
function AccountDetails({ state, dates, saved, manage }: {
  state: ReturnType<typeof useAccount>; dates: boolean; saved: boolean; manage: boolean
}) {
  const { loaded, selection, busy, reading, progress } = state
  const erase = <Button size="sm" color="red" variant="outline" title="Erase saved games" onClick={() => void state.remove()}>Erase</Button>
  return (
    <>
      {manage && saved && !busy && loaded && (
        <div className="account-manage">
          <p className="small muted">Saved {localStamp(loaded.history.savedAt)}.</p>
          <div className="account-tools">
            <Button size="sm" onClick={() => state.load(true)}>Recheck all history</Button>
            {erase}
          </div>
        </div>
      )}
      {(reading || progress || state.message) && (
        <span role="status" className="small">{reading ? 'Reading saved games…' : progress || state.message}</span>
      )}
      {state.error && <span role="alert" className="small error">{state.error}</span>}
      {state.error === unreadableSave && !busy && erase}
      {dates && loaded && <GameDateRange bounds={loaded.bounds} dates={loaded.dates} onChange={state.change} />}
      {dates && selection?.error && <span role="alert" className="error small">{selection.error}</span>}
    </>
  )
}
