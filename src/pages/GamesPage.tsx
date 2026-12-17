import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Color } from '../pgn/types'
import { rankedDepartures } from '../practice/departures'
import { GameAccount, useAccount } from '../practice/GameAccount'
import { GameChecker } from '../practice/GameChecker'
import { providers } from '../practice/gameSources'
import { GameMode } from '../practice/GameQuiz'
import { GameResults, StartingBoard, type GameBatch } from '../practice/GameResults'
import { ComparisonMode, EncounterSettings, useEncounterSetting } from '../practice/ReviewOptions'
import { combineBooks, createReview, extendsReview, type ReviewSource } from '../practice/reviewGames'
import type { Repertoire } from '../repertoire'
import { navigate, routeHref, type Route } from '../router'
import { preference, remember } from '../storage/reviewPrefs'
import { type PracticeSettings, type SlotInfo } from '../storage/slots'
import { AppHeader, Footer } from '../ui/Chrome'
import { repertoireName, sideName } from '../ui/format'
import { openPractice, useSlotInfos } from './actions'
import { LoadingScreen, useTitle } from './common'
import './games.css'

type Book = { rep: Repertoire; settings: PracticeSettings }
type Selection = Record<Color, string[] | null>
const slotId = (info: SlotInfo) => info.slot.id ?? 'legacy'

function initialSelection(color: Color, route: Route): string[] | null {
  if (route.color === color) return [route.id ?? 'legacy']
  const saved = preference('books.' + color)
  return saved === null ? null : saved.split(',').filter(Boolean)
}

export function GamesPage({ route }: { route: Route }) {
  const { infos, failed, refresh } = useSlotInfos('practice')
  useTitle('OpenMoves · Review deviations')
  if (!infos) return (
    <LoadingScreen page="games" title="Opening repertoires" progress={null}
      error={failed ? 'Couldn’t read your repertoires.' : null} retry={refresh} />
  )
  return <Workspace route={route} infos={infos} />
}

function Workspace({ route, infos }: { route: Route; infos: SlotInfo[] }) {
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
  const book = opened?.selected === selected ? opened.book : undefined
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
      setOpened({ selected, book: { rep, settings: docs[0].settings } })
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
        <a className="link" href="#/practice">Add a {sideName(color)} repertoire in Practice</a>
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
          <CustomSearch route={route} book={book} color={color} />
        ) : (
          <SavedReview book={book} route={route} color={color} controls={controls} hasBooks={!!books.length} />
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
        <h1>Review deviations</h1>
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
                ← Back to practice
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

function CustomSearch({ route, book, color }: { route: Route; book: Book; color: Color }) {
  const [batch, setBatch] = useState<GameBatch | null>(null)
  const drill = useDrill(route, batch, setBatch)
  return (
    <>
      <ReviewHeading route={route} color={color} />
      <GameChecker {...book} color={color} batch={batch} setBatch={setBatch}
        practicing={drill.practicing} onPractice={drill.start} />
    </>
  )
}

function SavedReview({ book, color, route, controls, hasBooks }: {
  book?: Book; color: Color; route: Route; controls: React.ReactNode; hasBooks: boolean
}) {
  const lichess = useAccount('lichess')
  const chesscom = useAccount('chesscom')
  const accounts = [lichess, chesscom]
  const [recent, setRecent] = useState(() => preference('comparison') !== 'first')
  const encounters = useEncounterSetting()
  const { limit } = encounters
  const [quiz, setQuiz] = useState(false)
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
  const reading = accounts.some((a) => a.included && a.reading)
  const invalid = accounts.some((a) => a.included && a.selection?.error)
  const busy = accounts.some((a) => a.busy)
  const included = accounts.filter((a) => a.included)
  const loading = included.filter(a => a.busy).map(a => a.site).join(' + ')
  const missing = included.filter((a) => !a.selection && !a.busy && !a.reading).map((a) => a.site).join(', ')

  // Account snapshots change during a load. A filter change is a new comparison,
  // while another batch for the same choices must keep the user's board mounted.
  const first = lichess.included ? lichess.selection : null
  const second = chesscom.included ? chesscom.selection : null
  const filterKey = JSON.stringify(included.map(a => [
    a.provider, a.username.trim(), a.selection?.source.start ?? 0, a.selection?.source.end ?? Infinity,
  ]))
  const compare = useMemo(() => book && createReview(book.rep, color, recent, limit),
    [book, color, recent, limit, filterKey])
  const job = useMemo(() => {
    if (!compare || invalid) return null
    const sources: ReviewSource[] = []
    if (first) sources.push(first.source)
    if (second) sources.push(second.source)
    return sources.length ? { sources, compare, color, recent } : null
  }, [first, second, compare, color, recent, invalid])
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
        const label = sideName(color) + ' · ' + sources.map((s) => providers[s.account.provider]).join(' + ')
        setResult(prev => {
          let keep = prev?.job.compare === compare ? prev.batch : undefined
          // An unsuccessful update can withdraw an unsaved preview. Keep an
          // active position if it still exists, never a withdrawn game detail.
          if (keep && prev?.job.sources.some(old => {
            const next = sources.find(s => s.account.provider === old.account.provider)
            return !next || next.games.length < old.games.length
          })) {
            const key = keep.group?.key
            const group = (local.recent?.groups ?? rankedDepartures(local.rows)).find(g => g.key === key)
            keep = group ? { ...keep, group, detail: undefined } : undefined
          }
          return { job: active, batch: {
            ...keep, rows: local.rows, local: { ...local, label, partial: '' }, player: '', includeUnnamed: false, recent,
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

  const partial = included.filter((a) => a.loaded?.history.partial).map((a) => a.site + ' · ' + a.loaded!.history.partial)
  if (missing && job) partial.push('No saved games included from ' + missing + '.')
  const comparison = (
    <ComparisonMode recent={recent} onChange={next => {
      setRecent(next)
      remember('comparison', next ? null : 'first')
    }} />
  )
  const sources = (
    <div className="review-sources">
      {accounts.map((a) => <GameAccount key={a.provider} state={a} />)}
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
    <>
      <ReviewHeading route={route} color={color}>
        {!drill.practicing && (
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

      <div className="review-workspace" data-filters={showFilters || undefined} data-below={below || undefined}>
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
            {recent && <EncounterSettings {...encounters} />}
            {narrow && (drawer || (editingSetup && !setup)) && (
              <button className="btn primary view-board" onClick={() => closeDrawer(true)}>View board</button>
            )}
          </aside>
        )}
        <div className="review-stage" ref={stage} tabIndex={-1} role="region" aria-label="Game review">
          {unaided && !drill.practicing && comparison}
          {!showFilters && accounts.map((a) => a.busy ? (
            <div className="game-summary" key={a.provider}>
              <span role="status">{a.site} · {a.progress}</span>
              <button className="btn" disabled={a.progress === 'Saving games…'} onClick={a.cancel}>Cancel</button>
            </div>
          ) : (a.error || a.message) && (
            <p key={a.provider} className={a.error ? 'error' : 'muted'} role={a.error ? 'alert' : 'status'}>
              {a.site} · {a.error || a.message}
            </p>
          ))}
          {error && <p role="alert" className="error">{error}</p>}
          {batch?.local && book ? (
            <GameResults batch={{ ...batch, local: { ...batch.local, partial: partial.join(' ') } }}
              rep={book.rep} settings={book.settings} color={color} onChange={change}
              practicing={drill.practicing} onPractice={drill.start} />
          ) : (
            <StartingBoard color={color} settings={book?.settings}>
              {reading && !job ? 'Reading saved games…'
                : loading && !job && !invalid && book ? 'Loading ' + loading + '…'
                : job ? !error && (status || 'Comparing saved games…')
                : invalid ? 'Check the dates and times in Filters.'
                : !hasBooks ? !showFilters || below ? <a className="link" href="#/practice">Add a {sideName(color)} repertoire in Practice</a> : null
                : !book ? 'Select a repertoire to review.'
                : setup ? 'Load games from Lichess or Chess.com, or use a PGN.'
                : missing ? 'Load games for ' + missing + '.'
                : 'Select Lichess, Chess.com or both.'}
            </StartingBoard>
          )}
        </div>
      </div>
    </>
  )
}
