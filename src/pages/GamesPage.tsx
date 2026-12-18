import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Color } from '../pgn/types'
import { rankedDepartures } from '../practice/departures'
import { accountId, countRows } from '../practice/accountRows'
import { GameAccount, useAccount } from '../practice/GameAccount'
import { GameChecker } from '../practice/GameChecker'
import { providers, type Provider } from '../practice/gameSources'
import { GameMode } from '../practice/GameQuiz'
import { GameResults, type GameBatch } from '../practice/GameResults'
import type { CheckedGame } from '../practice/gameCheck'
import { OpponentDeviations, type BookPart } from '../practice/DeviationReview'
import { AdvancedSettings, ComparisonMode, ReplyWindowSettings, useEncounterSetting, useReplyWindow } from '../practice/ReviewOptions'
import { combineBooks, createReview, extendsReview, type ReviewSource } from '../practice/reviewGames'
import { StartingBoard } from '../practice/reviewParts'
import type { Repertoire } from '../repertoire'
import { navigate, routeHref, type Route } from '../router'
import { EXTRA_ACCOUNTS, readExtraAccounts, saveExtraAccount } from '../storage/gameUsernames'
import { preference, remember } from '../storage/reviewPrefs'
import { type PracticeSettings, type SlotInfo } from '../storage/slots'
import { AppHeader, Footer } from '../ui/Chrome'
import { repertoireName, sideName } from '../ui/format'
import { openPractice, useSlotInfos } from './actions'
import { LoadingScreen, useTitle } from './common'
import { useDismissed, warningKey } from './reviewNotices'
import './games.css'

type Book = { rep: Repertoire; settings: PracticeSettings; parts: BookPart[] }
type Mode = 'recent' | 'first' | 'opponent'
type Selection = Record<Color, string[] | null>
const slotId = (info: SlotInfo) => info.slot.id ?? 'legacy'

function initialSelection(color: Color, route: Route): string[] | null {
  if (route.color === color) return [route.id ?? 'legacy']
  const saved = preference('books.' + color)
  return saved === null ? null : saved.split(',').filter(Boolean)
}

export function GamesPage({ route }: { route: Route }) {
  const { infos, failed, refresh } = useSlotInfos('practice')
  useTitle('OpenMoves · Review mistakes')
  if (!infos) return (
    <LoadingScreen page="games" title="Opening repertoires" progress={null}
      error={failed ? 'Couldn’t read your repertoires.' : null} retry={refresh} />
  )
  return <Workspace route={route} infos={infos} refresh={refresh} />
}

function Workspace({ route, infos, refresh }: { route: Route; infos: SlotInfo[]; refresh(): Promise<void> }) {
  const [color, setColor] = useState<Color>(() => {
    if (route.color) return route.color
    const saved = preference('side')
    if (saved === 'w' || saved === 'b') return saved
    return !infos.some((i) => i.slot.color === 'w') && infos.length ? 'b' : 'w'
  })
  const [selection, setSelection] = useState<Selection>(() => ({
    w: initialSelection('w', route), b: initialSelection('b', route),
  }))
  const books = useMemo(() => infos.filter((info) => info.slot.color === color), [infos, color])
  const selected = useMemo(() => books.filter((info) =>
    !selection[color] || selection[color].includes(slotId(info))), [selection, books, color])
  const [opened, setOpened] = useState<{ selected: SlotInfo[]; book?: Book; error?: string }>()
  const [retry, setRetry] = useState(0)
  // After a repertoire is saved, the same selection is read again. Until then, keep showing
  // the book that is open, so an open search and its results stay on screen.
  const ids = selected.map(slotId).join('\n')
  const current = opened?.selected === selected || (!!opened?.book && opened.selected.map(slotId).join('\n') === ids)
  const book = current ? opened?.book : undefined
  const error = opened?.selected === selected ? opened.error : undefined

  // Read the playable PGNs only when the book selection changes. Never save
  // the combined graph or share progress between its contributing books.
  useEffect(() => {
    if (!selected.length) return
    let active = true
    void Promise.all(selected.map(async (info) => {
      const file = await openPractice(info.slot)
      if (!file || 'error' in file) throw new Error(file?.error || 'A selected repertoire could not be opened.')
      return file
    })).then((docs) => {
      if (!active) return
      const rep = docs.length === 1 ? docs[0].rep : combineBooks(docs.map((doc) => doc.rep))
      const parts = docs.map((doc) => ({ slot: doc.slot, name: repertoireName(doc.fileName), rep: doc.rep }))
      setOpened({ selected, book: { rep, settings: docs[0].settings, parts } })
    }).catch((err: Error) => {
      if (active) setOpened({ selected, error: err.message })
    })
    return () => { active = false }
  }, [selected, retry])

  const choose = (next: Color) => {
    setColor(next)
    if (!route.color) remember('side', next)
  }
  const changeSelection = (ids: string[]) => {
    const next = ids.length === books.length ? null : ids
    setSelection({ ...selection, [color]: next })
    // Opening a single card must not overwrite the user's saved Games filters.
    if (!route.color) remember('books.' + color, next?.join(',') ?? null)
  }

  const controls = (
    <section className="card review-books" aria-label="Repertoires">
      <div className="game-summary">
        <h2>Repertoires</h2>
        <div className="segmented" role="group" aria-label="Your side">
          {(['w', 'b'] as const).map((side) => (
            <button type="button" key={side} aria-pressed={side === color} onClick={() => choose(side)}>
              {sideName(side)}
            </button>
          ))}
        </div>
      </div>
      {!books.length ? (
        <a className="link" href="#/practice">Add a {sideName(color)} repertoire in Study</a>
      ) : (
        <>
          <div className="book-list">
            {books.map((info) => {
              const id = slotId(info)
              const checked = selected.includes(info)
              const ids = selected.map(slotId)
              return (
                <label className="check" key={id}>
                  <input type="checkbox" checked={checked}
                    onChange={() => changeSelection(checked ? ids.filter((key) => key !== id) : [...ids, id])} />
                  {repertoireName(info.meta.fileName)}
                </label>
              )
            })}
          </div>
          {books.length > 1 && (
            <div className="game-summary small">
              <span className="muted">{selected.length} of {books.length} selected</span>
              <button className="link" onClick={() => changeSelection(selected.length === books.length ? [] : books.map(slotId))}>
                {selected.length === books.length ? 'Clear all' : 'Select all'}
              </button>
            </div>
          )}
          {!selected.length && <p role="status">Select a repertoire to review.</p>}
          {selected.length > 1 && <p className="muted small">A move in any selected repertoire counts as prepared.</p>}
          {error ? (
            <p className="error" role="alert">{error} <button className="link" onClick={() => {
              setOpened(undefined)
              setRetry(retry + 1)
            }}>Retry</button></p>
          ) : !book && !!selected.length && <p role="status">Opening repertoires…</p>}
        </>
      )}
    </section>
  )

  return (
    <div className="start">
      <AppHeader page="games" />
      <main className="start-main game-page games-hub">
        {route.search && book ? (
          <CustomSearch route={route} book={book} color={color} onChanged={() => void refresh()} />
        ) : (
          <SavedReview book={book} route={route} color={color} controls={controls} hasBooks={!!books.length}
            onChanged={() => void refresh()} />
        )}
      </main>
      <Footer />
    </div>
  )
}

function ReviewHeading({ route, color, children }: { route: Route; color: Color; children?: React.ReactNode }) {
  return (
    <header className="setup-head">
      <div className="setup-title">
        <h1>Review mistakes</h1>
        {(route.drill || route.search) && <span className="muted">{sideName(color)}</span>}
      </div>
      <div className="setup-actions">
        {route.drill ? (
          <button className="btn" onClick={() => history.back()}>← Back to results</button>
        ) : route.search ? (
          <a className="btn" href={routeHref({ ...route, search: undefined })}>← Saved games</a>
        ) : (
          <>
            {route.color && (
              <a className="link small" href={routeHref({ page: 'practice', color: route.color, id: route.id })}>
                ← Back to Study
              </a>
            )}
            {children}
          </>
        )}
      </div>
    </header>
  )
}

function useDrill(route: Route, batch: GameBatch | null, change: (batch: GameBatch) => void) {
  const practicing = !!route.drill && !!batch?.canResume
  useLayoutEffect(() => {
    if (route.drill && !practicing) navigate({ ...route, drill: undefined }, { replace: true })
  }, [route, practicing])
  function start() {
    if (!batch) return
    change({ ...batch, canResume: true })
    navigate({ ...route, drill: true })
  }
  return { practicing, start }
}

function CustomSearch({ route, book, color, onChanged }: { route: Route; book: Book; color: Color; onChanged(): void }) {
  const [batch, setBatch] = useState<GameBatch | null>(null)
  const drill = useDrill(route, batch, setBatch)
  return (
    <>
      <ReviewHeading route={route} color={color} />
      <GameChecker {...book} color={color} batch={batch} setBatch={setBatch}
        practicing={drill.practicing} onPractice={drill.start} onChanged={onChanged} />
    </>
  )
}

function siteMessage(site: string, message: string) {
  return message.startsWith(site) ? message : site + ' · ' + message
}

// Errors keep a visible status even after closing the explanation. A
// different source or failed request gets a fresh disclosure.
function ReviewNotice({ title, messages }: { title: string; messages: string[] }) {
  const [expanded, setExpanded] = useState(true)
  const trigger = useRef<HTMLButtonElement>(null)
  const id = useId()
  function dismiss() {
    setExpanded(false)
    trigger.current?.focus({ preventScroll: true })
  }
  return (
    <section className="review-warning" aria-label="Review status" onKeyDown={e => {
      if (e.key === 'Escape' && expanded) {
        e.preventDefault()
        dismiss()
      }
    }}>
      <button className="link" ref={trigger} aria-expanded={expanded} aria-controls={id}
        onClick={() => setExpanded(!expanded)}>
        <span aria-hidden="true">{expanded ? '▾ ' : '▸ '}</span>{title}{!expanded && ' · Details'}
      </button>
      <div id={id} hidden={!expanded}>
        {messages.map(message => <p key={message}>{message}</p>)}
      </div>
      {expanded && <button type="button" className="notice-close" aria-label="Dismiss review notice" onClick={dismiss}>
        <span aria-hidden="true">×</span>
      </button>}
    </section>
  )
}

// A closed warning leaves nothing behind, here or after a reload, until it changes.
function PartialNotice({ messages, onDismiss }: { messages: string[]; onDismiss(): void }) {
  return (
    <section className="review-warning partial-notice" aria-label="Partial results" onKeyDown={e => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault()
        onDismiss()
      }
    }}>
      <div>
        <p className="notice-title">Partial results</p>
        {messages.map(message => <p key={message}>{message}</p>)}
      </div>
      <button type="button" className="notice-close" aria-label="Close the partial results warning" onClick={onDismiss}>
        <span aria-hidden="true">×</span>
      </button>
    </section>
  )
}

type AccountState = ReturnType<typeof useAccount>

/** Every row of one site, always the same hooks: the first row, then EXTRA_ACCOUNTS (4) more. */
function useSiteAccounts(provider: Provider, several: boolean, shown: boolean[]): AccountState[] {
  const first = useAccount(provider)
  const second = useAccount(provider, 1, several && shown[0])
  const third = useAccount(provider, 2, several && shown[1])
  const fourth = useAccount(provider, 3, several && shown[2])
  const fifth = useAccount(provider, 4, several && shown[3])
  return [first, second, third, fourth, fifth]
}

const listedRows = (provider: Provider) => readExtraAccounts(provider).map((row) => row !== null)

/** The previous array while it holds the same items, so memos that depend on it hold too. */
function useSameItems<T>(items: T[]): T[] {
  const last = useRef(items)
  if (last.current.length !== items.length || items.some((item, i) => item !== last.current[i])) last.current = items
  return last.current
}

function SavedReview({ book, color, route, controls, hasBooks, onChanged }: {
  book?: Book; color: Color; route: Route; controls: React.ReactNode; hasBooks: boolean; onChanged(): void
}) {
  // Advanced settings → Several accounts per site. Off, each site lists only its first row; the
  // other rows keep their names, checkboxes and saved games for when it is on again.
  const [several, setSeveral] = useState(() => preference('several') === 'on')
  const [listedSlots, setListedSlots] = useState(() => ({ lichess: listedRows('lichess'), chesscom: listedRows('chesscom') }))
  const [focusRow, setFocusRow] = useState('')
  const rows = [...useSiteAccounts('lichess', several, listedSlots.lichess), ...useSiteAccounts('chesscom', several, listedSlots.chesscom)]
  const accounts = rows.filter((a) => !a.slot || (several && listedSlots[a.provider][a.slot - 1]))
  const counted = countRows(accounts)
  const duplicate = (a: AccountState) => !!counted.find((c) => c.row === a)?.duplicate
  // A site's first row, even without a name, keeps the default prompts; other rows need one.
  const included = counted.filter((c) => c.counts || (!c.row.slot && c.row.included)).map((c) => c.row)
  const siteRows = (provider: Provider) => accounts.filter((a) => a.provider === provider)
  /** The site, and the username when the site lists several rows. */
  const siteOf = (a: AccountState) => siteRows(a.provider).length > 1 && a.username.trim() ? a.site + ' (' + a.username.trim() + ')' : a.site

  function switchSeveral(on: boolean) {
    setSeveral(on)
    remember('several', on ? 'on' : null)
  }

  function addRow(provider: Provider) {
    const index = listedSlots[provider].indexOf(false)
    if (index < 0) return
    void saveExtraAccount(provider, index, { username: '', included: true })
    setListedSlots({ ...listedSlots, [provider]: listedSlots[provider].map((on, i) => on || i === index) })
    setFocusRow(provider + (index + 1))
  }

  function removeRow(a: AccountState) {
    // Takes the row off the list only: its saved games stay, and entering the name again shows them.
    a.edit('')
    void saveExtraAccount(a.provider, a.slot - 1, null)
    setListedSlots({ ...listedSlots, [a.provider]: listedSlots[a.provider].map((on, i) => on && i !== a.slot - 1) })
    requestAnimationFrame(() => document.querySelector<HTMLElement>(`.account-add[data-provider=${a.provider}]`)?.focus())
  }
  const [mode, setMode] = useState<Mode>(() => {
    const saved = preference('comparison')
    return saved === 'first' || saved === 'opponent' ? saved : 'recent'
  })
  const recent = mode === 'recent'
  // Opponent deviations look at the first departure in each game, from your opponent's side.
  const opponent = mode === 'opponent'
  const encounters = useEncounterSetting()
  const replies = useReplyWindow()
  const { limit } = encounters
  const [quizChoice, setQuiz] = useState(false)
  const quiz = quizChoice && !opponent
  const [notice, setNotice] = useState('')
  const dismissed = useDismissed()
  const [narrow, setNarrow] = useState(() => matchMedia('(max-width: 800px)').matches)
  const [collapsed, setCollapsed] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const toggle = useRef<HTMLButtonElement>(null)
  const filters = useRef<HTMLElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const media = matchMedia('(max-width: 800px)')
    const resize = () => {
      setNarrow(media.matches)
      setDrawer(media.matches && !!filters.current?.contains(document.activeElement))
    }
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const reading = included.some((a) => a.reading)
  const invalid = included.some((a) => a.selection?.error)
  const busy = accounts.some((a) => a.busy)
  const loading = included.filter(a => a.busy).map(siteOf).join(' + ')
  const missing = included.filter((a) => !a.selection && !a.busy && !a.reading).map(siteOf).join(', ')

  // Account snapshots change during a load. A filter change is a new comparison,
  // while another batch for the same choices must keep the user's board mounted.
  const selections = useSameItems(included.flatMap((a) => a.selection ? [a.selection] : []))
  const filterKey = JSON.stringify(included.map(a => [
    a.provider, a.username.trim(), a.selection?.source.start ?? 0, a.selection?.source.end ?? Infinity,
  ]))
  const compare = useMemo(() => book && createReview(book.rep, color, recent, limit, opponent),
    [book, color, recent, limit, opponent, filterKey])
  const job = useMemo(() => {
    if (!compare || invalid) return null
    const sources: ReviewSource[] = selections.map((selection) => selection.source)
    return sources.length ? { sources, compare, color, recent } : null
  }, [selections, compare, color, recent, invalid])
  // Finish a valid prefix even if more games arrive during a slow comparison.
  // The next pass takes only the newest pending snapshot. Changed filters,
  // withdrawn records and other non-prefix replacements invalidate it at once.
  const [running, setRunning] = useState<typeof job>(null)
  const active = running && job && running.compare === job.compare &&
    extendsReview(job.sources, running.sources) ? running : job
  const [result, setResult] = useState<{ job: NonNullable<typeof job>; batch: GameBatch }>()
  const current = job && result?.job.compare === compare ? result : null
  const batch = current ? { ...current.batch, quiz,
    loading: loading || (current.job !== job ? 'Loading comparison' : undefined) } : null
  // Opponent deviations groups these again whenever the list itself changes.
  const checked = useMemo(() => current?.batch.rows.filter((row): row is CheckedGame => !!row.result) ?? [],
    [current?.batch.rows])
  function change(next: GameBatch) {
    // The latest snapshot may have landed between an interaction and this update.
    setResult(prev => prev && prev.job.compare === compare ? {
      ...prev, batch: { ...next, rows: prev.batch.rows, local: prev.batch.local },
    } : prev)
  }
  const drill = useDrill(route, batch, change)
  const unaided = drill.practicing || (quiz && !!job)
  const setup = !accounts.some((account) => account.loaded)
  const [editingSetup, setEditingSetup] = useState(false)
  const below = narrow && (setup || editingSetup) && !drawer
  const showFilters = !unaided && (narrow ? drawer || below || !!route.search : !collapsed || !job)
  const wasBelow = useRef(below)
  useLayoutEffect(() => {
    // The initial form sits below the board. Bring the first result back
    // into view when a mobile import replaces that form.
    if (wasBelow.current && !below && narrow && !setup && !drawer && !reading && window.scrollY > 0) {
      window.scrollTo(0, 0)
    }
    wasBelow.current = below
  }, [below, narrow, drawer, setup, reading])

  function closeDrawer(focusBoard: boolean) {
    setEditingSetup(false)
    setDrawer(false)
    const target = focusBoard ? stage.current : toggle.current
    target?.focus({ preventScroll: true })
    window.scrollTo(0, 0)
  }

  useEffect(() => {
    setError('')
    setStatus('')
    if (!active) {
      setRunning(null)
      setResult(undefined)
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    const { sources, compare, color, recent } = active
    const timer = setTimeout(async () => {
      setRunning(active)
      try {
        const local = await compare(sources, signal, (done, total) => {
          if (!signal.aborted) setStatus('Comparing saved games… ' + done + ' / ' + total)
        })
        if (signal.aborted) return
        const label = sideName(color) + ' · ' + sources.map(({ account }) =>
          providers[account.provider] + (sources.filter((s) => s.account.provider === account.provider).length > 1 ? ' ' + account.username : ''),
        ).join(' + ')
        setResult(prev => {
          let keep = prev?.job.compare === compare ? prev.batch : undefined
          // An unsuccessful update can withdraw an unsaved preview. Keep an
          // active position if it still exists, never a withdrawn game detail.
          if (keep && prev?.job.sources.some(old => {
            const next = sources.find(s => accountId(s.account) === accountId(old.account))
            return !next || next.games.length < old.games.length
          })) {
            const key = keep.group?.key
            const group = (local.recent?.groups ?? rankedDepartures(local.rows)).find(g => g.key === key)
            keep = group ? { ...keep, group, detail: undefined } : undefined
          }
          return { job: active, batch: {
            ...keep, rows: local.rows, local: { ...local, label }, player: '', includeUnnamed: false, recent,
          } }
        })
      } catch (err) {
        if (signal.aborted) return
        setResult(undefined)
        setError(err instanceof Error ? err.message : 'Couldn’t compare saved games.')
      } finally {
        if (!signal.aborted) setRunning(null)
      }
    }, 60)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [active])

  // An idle account is setup, and a busy account may still be between
  // monthly archives. Neither is evidence that a comparison failed.
  const warnings = included.flatMap(a => a.loaded?.history.partial
    ? [{ key: warningKey(a.loaded.history), text: siteMessage(siteOf(a), a.loaded.history.partial) }] : [])
  const shown = warnings.filter(w => !dismissed.keys.includes(w.key))
  const failed = included.filter(a => a.error)
  const errors = failed.map(a => siteMessage(siteOf(a), a.error))
  if (error) errors.push(error)
  // Results without a failed account are partial too. Closing a warning never hides that.
  const missed = failed.filter(a => job && !a.loaded)
  const partial = [...warnings.map(w => w.text), ...missed.map(a => siteMessage(siteOf(a), a.error))].join(' ') || undefined
  const errorTitle = missed.length ? 'Partial results' : 'Review error'
  const errorKey = JSON.stringify([errors, failed.map(a => [a.provider, a.username, a.issueVersion])])
  const announcement = [
    errors.length ? errorTitle + '. ' + errors.join(' ') : '',
    shown.length ? 'Partial results. ' + shown.map(w => w.text).join(' ') : '',
  ].filter(Boolean).join(' ')
  const progress = showFilters ? [] : accounts.filter(a => !duplicate(a) && (a.busy || a.message))
  const notices = progress.length || errors.length || shown.length || notice ? (
    // Below the board, so a notice never moves it.
    <div className="review-notices">
      {progress.map((a) => a.busy ? (
        <div className="game-summary" key={a.provider + a.slot}>
          <span role="status">{siteMessage(siteOf(a), a.progress)}</span>
          <button className="btn" disabled={a.progress === 'Saving games…'} onClick={a.cancel}>Cancel</button>
        </div>
      ) : (
        <p key={a.provider + a.slot} className="muted" role="status">{siteMessage(siteOf(a), a.message)}</p>
      ))}
      {!!errors.length && <ReviewNotice key={errorKey} title={errorTitle} messages={errors} />}
      {!!shown.length && <PartialNotice messages={shown.map(w => w.text)} onDismiss={() => {
        dismissed.dismiss(shown.map(w => w.key))
        stage.current?.focus({ preventScroll: true })
      }} />}
      {notice && (
        <p role="status" className="review-notice">
          {notice} <button className="link" onClick={() => setNotice('')}>Dismiss</button>
        </p>
      )}
    </div>
  ) : null
  const comparison = (
    <ComparisonMode recent={recent} opponent={opponent} onChange={next => {
      setMode(next ? 'recent' : 'first')
      remember('comparison', next ? null : 'first')
    }} onOpponent={() => {
      if (batch) change({ ...batch, detail: undefined, allGames: false, canResume: false })
      setMode('opponent')
      remember('comparison', 'opponent')
    }} />
  )
  const sources = (
    <div className="review-sources">
      {(['lichess', 'chesscom'] as const).map((provider) => {
        const listed = siteRows(provider)
        return (
          <Fragment key={provider}>
            {listed.map((a, i) => (
              <GameAccount key={a.provider + a.slot} state={a} number={listed.length > 1 ? i + 1 : undefined}
                duplicate={duplicate(a)} autoFocus={focusRow === a.provider + a.slot}
                onRemove={a.slot ? () => removeRow(a) : undefined} />
            ))}
            {several && listed.length <= EXTRA_ACCOUNTS && (
              <button type="button" className="btn small account-add" data-provider={provider} onClick={() => addRow(provider)}>
                + Add {providers[provider]} account
              </button>
            )}
          </Fragment>
        )
      })}
      <button className="btn" disabled={!book || busy} onClick={() => {
        window.scrollTo(0, 0)
        navigate({ ...route, search: true })
      }}>
        PGN or custom search
      </button>
      {setup && <p className="muted small">Games stay in this browser.</p>}
    </div>
  )
  const choices = <div className="review-choices">{comparison}{controls}</div>
  return (
    <div className="review-workspace" data-below={below || undefined}>
      {/* The left column: the heading, its mode switches and the filters. */}
      <div className="review-side">
        <ReviewHeading route={route} color={color}>
          {!drill.practicing && !opponent && (
            <GameMode quiz={quiz} onChange={(next) => {
              if (batch) change({ ...batch, detail: undefined, allGames: false, canResume: false })
              setDrawer(false)
              setQuiz(next)
            }} />
          )}
          {!unaided && (narrow || job) && (
            <button className="btn filter-toggle" ref={toggle} aria-controls="review-filters"
              aria-expanded={below ? undefined : showFilters}
              onClick={() => {
                if (!narrow) setCollapsed(!collapsed)
                else if (drawer) closeDrawer(false)
                else {
                  setEditingSetup(false)
                  setDrawer(true)
                  requestAnimationFrame(() => {
                    // A tap or Tab may already have reached the username field.
                    // Do not redirect its next keystroke to the drawer.
                    if (!filters.current || filters.current.hidden || filters.current.contains(document.activeElement)) return
                    const input = setup && filters.current.querySelector<HTMLInputElement>('.account-name input:enabled')
                    const target = input || filters.current
                    target?.focus({ preventScroll: true })
                    target?.scrollIntoView({ block: 'nearest' })
                  })
                }
              }}>
              {narrow ? drawer ? 'Close filters' : setup ? 'Set up games' : 'Filters'
                : showFilters ? 'Hide filters' : 'Show filters'}
            </button>
          )}
        </ReviewHeading>
        {unaided && !drill.practicing && comparison}
        {!unaided && (
          <aside id="review-filters" className="review-filters" ref={filters} aria-label="Review filters"
            tabIndex={-1} hidden={!showFilters}
            onFocusCapture={(e) => {
              // A result from one account must not hide the other username mid-edit.
              if (below && setup) setEditingSetup(e.target.matches('input,select,summary'))
            }}
            onKeyDown={(e) => {
              if (narrow && drawer && e.key === 'Escape' && !e.defaultPrevented) {
                e.preventDefault()
                closeDrawer(false)
              }
            }}>
            {choices}
            {sources}
            {opponent && <ReplyWindowSettings {...replies} />}
            <AdvancedSettings encounters={!opponent && recent ? encounters : undefined}>
              <div className="account-options">
                <label className="check">
                  <input type="checkbox" checked={several} onChange={(e) => switchSeveral(e.target.checked)} />
                  Several accounts per site
                </label>
                <p className="muted small">
                  {several ? 'Only checked rows count. Removing or changing a row, or turning this off, keeps saved games.'
                    : 'Lists more than one account for a site, each with its own checkbox.'}
                </p>
              </div>
            </AdvancedSettings>
            {narrow && (drawer || (editingSetup && !setup)) && (
              <button className="btn primary view-board" onClick={() => closeDrawer(true)}>View board</button>
            )}
          </aside>
        )}
      </div>
      <div className="review-stage" ref={stage} tabIndex={-1} role="region" aria-label="Game review">
        {/* Always mounted, so a new warning or error is announced wherever it is shown. */}
        <div className="review-live" aria-live="polite" aria-atomic="true">{announcement}</div>
        {batch?.local && book && opponent ? (
          <OpponentDeviations rows={checked} label={batch.local.label}
            color={color} window={replies.window} settings={book.settings} loading={batch.loading}
            parts={book.parts} partial={partial} notices={notices}
            onAdded={(message) => {
              setNotice(message + ' Games through this position now count as prepared.')
              onChanged()
            }} />
        ) : batch?.local && book ? (
          <GameResults batch={batch} partial={partial} notices={notices}
            rep={book.rep} settings={book.settings} color={color} onChange={change}
            practicing={drill.practicing} onPractice={drill.start} />
        ) : (
          <StartingBoard color={color} settings={book?.settings} notices={notices}>
            {reading && !job ? 'Reading saved games…'
              : loading && !job && !invalid && book ? 'Loading ' + loading + '…'
              : job ? !error && (status || 'Comparing saved games…')
              : invalid ? 'Check the dates and times in Filters.'
              : !hasBooks ? !showFilters || below ? <a className="link" href="#/practice">Add a {sideName(color)} repertoire in Study</a> : null
              : !book ? 'Select a repertoire to review.'
              : setup ? 'Load games from Lichess or Chess.com, or use a PGN.'
              : missing ? 'Load games for ' + missing + '.'
              : 'Select Lichess, Chess.com or both.'}
          </StartingBoard>
        )}
      </div>
    </div>
  )
}
