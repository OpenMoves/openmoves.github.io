// Loading an account's games. A load belongs to the tab, not to the page that shows it: leaving the
// page keeps it running, and opening the page again shows it, or how it ended.

import { StaleDataError } from '../storage/kv'
import { extraAccount, EXTRA_ACCOUNTS, readGameUsername } from '../storage/gameUsernames'
import { preference } from '../storage/reviewPrefs'
import { store } from '../storage/slots'
import { plural } from '../ui/format'
import { readAccount, savedState, SyncStoppedError, syncAccount, type Account, type AccountHistory } from './accountHistory'
import { accountId, countRows, type AccountRow } from './accountRows'
import { replacedElsewhere, SavedGamesChangedError } from './gameHistory'
import { providers, validUsername, type Provider } from './gameSources'

export interface Outcome {
  message: string
  /** Something is wrong, and games are missing because of it. */
  error: string
  /** The error is that another tab restored or deleted the data: this tab can't save any more. */
  stale: boolean
}

export interface Load {
  account: Account
  /** Started by the website, not by you. */
  auto: boolean
  /** Only looks for new games of a complete history: nothing to see until it has some. */
  quiet: boolean
  controller: AbortController
  progress: string
  /** The games to show, when there are more than before. */
  history?: AccountHistory | null
  outcome?: Outcome
}

const loads = new Map<string, Load>()
const watchers = new Map<string, Set<(load: Load) => void>>()
const RECENT = 5 * 60_000
/** When this tab last looked at each account. */
const checked = new Map<string, number>()

function update(load: Load, patch: Partial<Load>) {
  Object.assign(load, patch)
  for (const show of watchers.get(accountId(load.account)) ?? []) show(load)
}

/** Shows an account's load as it goes, from now on. One that ended while nothing showed it is shown once. */
export function watchLoad(account: Account, show: (load: Load) => void) {
  const id = accountId(account)
  const all = watchers.get(id) ?? new Set()
  watchers.set(id, all.add(show))
  const load = loads.get(id)
  if (load) show(load)
  if (load?.outcome) loads.delete(id)
  return () => void all.delete(show)
}

export const cancelLoad = (account: Account) => loads.get(accountId(account))?.controller.abort()

/** One load per site at a time, over all tabs. The sites refuse more, and a second tab then finds
 * the first one's games already saved. */
const inTurn = <T,>(provider: Provider, signal: AbortSignal, load: () => Promise<T>): Promise<T> =>
  navigator.locks ? navigator.locks.request('openmoves.games.' + provider, { signal }, load) as Promise<T> : load()

export async function loadGames(account: Account, { recheckAll = false, auto = false, quiet = false } = {}) {
  const id = accountId(account)
  const running = loads.get(id)
  if (running && !running.outcome) {
    // Asked for while it was being done quietly.
    if (!auto) update(running, { auto, quiet: false })
    return
  }
  const load: Load = { account, auto, quiet, controller: new AbortController(), progress: 'Loading games…' }
  loads.set(id, load)
  checked.set(id, Date.now())
  update(load, {})
  const { signal } = load.controller
  const site = providers[account.provider]
  const outcome: Outcome = { message: '', error: '', stale: false }
  /** How many games were saved. */
  let before: number | undefined
  let history: AccountHistory | null | undefined
  try {
    history = await inTurn(account.provider, signal, () =>
      syncAccount(store(), account, signal, (progress) => update(load, { progress }), recheckAll, (games) => {
        before ??= games.length
        if (!load.quiet) update(load, { history: { account, games, savedAt: 0, complete: false } })
      }))
    const added = history.games.length - (before ?? 0)
    if (!history.games.length) outcome.message = 'No public games found on ' + site + '.'
    else if (before) outcome.message = added ? plural(added, 'new game') + '.' : 'No new games.'
  } catch (err) {
    if (err instanceof SyncStoppedError) history = err.saved
    // What another tab saved, or that it removed them.
    else if (err instanceof SavedGamesChangedError) history = await readAccount(store(), account).catch(() => undefined)
    const reason = err instanceof Error ? err.message : 'Couldn’t load games.'
    if (signal.aborted) {
      outcome.message = 'Stopped.' + (history ? ' The games so far are saved.' : '')
      // Not started again by itself on this visit.
      checked.set(id, Infinity)
    } else if (load.auto && err instanceof SyncStoppedError && err.tryLater) {
      // Nothing is wrong. The games so far are saved, and it goes on from there.
      outcome.message = load.quiet ? '' : 'Loading goes on in a few minutes.'
      checked.set(id, Date.now())
      setTimeout(checkGames, RECENT + 1000)
    } else if (err instanceof StaleDataError) {
      outcome.stale = true
      outcome.error = replacedElsewhere + ' Nothing was saved here. Reload this page to continue.'
    } else if (!(load.auto && err instanceof SavedGamesChangedError)) {
      outcome.error = reason + (history && !history.complete ? ' The games so far are saved.' : '')
    }
  }
  if (load.quiet) outcome.message = ''
  // Without an open page, the next one says how it ended.
  if (watchers.get(id)?.size) loads.delete(id)
  update(load, { outcome, progress: '', ...(history !== undefined && { history }) })
}

// ---- on every visit ---------------------------------------------------------------------

/** The accounts whose games count: named and checked on the Review or Study page. */
function accountsInUse(): Account[] {
  const rows = (['lichess', 'chesscom'] as const).flatMap((provider): AccountRow[] => {
    const more = preference('several') === 'on'
      ? Array.from({ length: EXTRA_ACCOUNTS }, (_, i) => extraAccount(provider, i)).flatMap((row) => row ? [{ provider, ...row }] : []) : []
    return [{ provider, username: readGameUsername(provider), included: preference(provider) !== 'off' }, ...more]
  })
  return countRows(rows).filter(({ row, counts }) => counts && validUsername(row.username.trim()))
    .map(({ row: { provider, username } }) => ({ provider, username: username.trim() }))
}

/** Gets the games played since the last visit, and goes on with a first load that didn't finish.
 * An account without saved games waits for you to load it. */
async function checkGames() {
  if (document.hidden) return
  for (const account of accountsInUse()) {
    const id = accountId(account)
    if (Date.now() - (checked.get(id) ?? 0) < RECENT) continue
    const saved = await savedState(store(), account).catch(() => null)
    if (!saved) continue
    void loadGames(account, { auto: true, quiet: saved === 'complete' })
  }
}

/** Checks once the page has settled, and again whenever you come back to the tab. */
export function keepGamesCurrent() {
  const timer = setTimeout(checkGames, 1000)
  document.addEventListener('visibilitychange', checkGames)
  return () => {
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', checkGames)
  }
}
