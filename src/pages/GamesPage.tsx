import { useEffect, useLayoutEffect, useMemo, useState } from 'react'
import type { Color } from '../pgn/types'
import { GameAccount, useAccount } from '../practice/GameAccount'
import { GameChecker } from '../practice/GameChecker'
import { providers } from '../practice/gameSources'
import { GameMode } from '../practice/GameQuiz'
import { GameResults, type GameBatch } from '../practice/GameResults'
import { combineBooks, reviewGames, type ReviewSource } from '../practice/reviewGames'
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
          <SavedReview book={book} route={route} color={color} controls={controls} />
        )}
      </main>
      <Footer />
    </div>
  )
}

function ReviewHeading({ route, color, onSearch }: { route: Route; color: Color; onSearch?: () => void }) {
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
            <button className="btn" disabled={!onSearch} onClick={onSearch}>PGN or custom search</button>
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

function SavedReview({ book, color, route, controls }: {
  book?: Book; color: Color; route: Route; controls: React.ReactNode
}) {
  const lichess = useAccount('lichess')
  const chesscom = useAccount('chesscom')
  const accounts = [lichess, chesscom]
  const [recent, setRecent] = useState(() => preference('comparison') !== 'first')
  const [quiz, setQuiz] = useState(false)
  const [collapsed, setCollapsed] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const reading = accounts.some((a) => a.included && a.reading)
  const invalid = accounts.some((a) => a.included && a.selection?.error)
  const busy = accounts.some((a) => a.busy)
  const included = accounts.filter((a) => a.included)
  const missing = included.filter((a) => !a.selection).map((a) => a.site).join(', ')

  // Use object identity to discard a late read or comparison even when the
  // player switches back to the same options while a job is being cancelled.
  const first = lichess.included ? lichess.selection : null
  const second = chesscom.included ? chesscom.selection : null
  const job = useMemo(() => {
    if (!book || invalid || reading) return null
    const sources: ReviewSource[] = []
    if (first) sources.push(first.source)
    if (second) sources.push(second.source)
    return sources.length ? { sources, book, color, recent } : null
  }, [first, second, book, color, recent, invalid, reading])
  const [result, setResult] = useState<{ job: typeof job; batch: GameBatch }>()
  const current = result && job && result.job === job ? result.batch : null
  const batch = current?.local ? { ...current, quiz } : null
  function change(next: GameBatch) {
    setResult({ job, batch: next })
  }
  const drill = useDrill(route, batch, change)
  const unaided = drill.practicing || (quiz && !!job)
  const hideFilters = unaided || (collapsed && !!job && !busy)

  useEffect(() => {
    setResult(undefined)
    setError('')
    setStatus('')
    if (!job) return
    const controller = new AbortController()
    const { signal } = controller
    const { sources, book, color, recent } = job
    const timer = setTimeout(async () => {
      try {
        const local = await reviewGames(sources, book.rep, color, recent, signal, (done, total) => {
          if (!signal.aborted) setStatus('Comparing saved games… ' + done + ' / ' + total)
        })
        if (signal.aborted) return
        const label = sideName(color) + ' · ' + sources.map((s) => providers[s.account.provider]).join(' + ')
        setResult({ job, batch: {
          rows: local.rows, local: { ...local, label, partial: '' }, player: '', includeUnnamed: false, recent,
        } })
      } catch (err) {
        if (!signal.aborted) setError(err instanceof Error ? err.message : 'Couldn’t compare saved games.')
      }
    }, 100)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [job])

  const partial = included.filter((a) => a.loaded?.history.partial).map((a) => a.site + ' · ' + a.loaded!.history.partial)
  if (missing && job) partial.push('No saved games included from ' + missing + '.')
  const onSearch = book && !busy ? () => navigate({ ...route, search: true }) : undefined
  return (
    <>
      <ReviewHeading route={route} color={color} onSearch={onSearch} />
      {!drill.practicing && (
        <div className="review-options">
          <div className="comparison-mode" role="group" aria-label="Comparison">
            {['First departure', 'Last 5 encounters'].map((label, i) => (
              <button key={label} aria-pressed={recent === (i === 1)}
                onClick={() => { setRecent(i === 1); remember('comparison', i === 1 ? null : 'first') }}>
                {label}
              </button>
            ))}
          </div>
          {job && !quiz && !busy && (
            <button className="link" aria-expanded={!collapsed} onClick={() => setCollapsed(!collapsed)}>
              {collapsed ? 'Show filters' : 'Hide filters'}
            </button>
          )}
          <GameMode quiz={quiz} onChange={(next) => {
            if (batch) change({ ...batch, detail: undefined, allGames: false, canResume: false })
            setQuiz(next)
          }} />
        </div>
      )}
      {(!hideFilters || busy) && (
        <div className="review-filters">
          {!hideFilters && controls}
          {accounts.map((a) => (!hideFilters || a.busy) && <GameAccount key={a.provider} state={a} />)}
        </div>
      )}
      {hideFilters && accounts.map((a) => a.error && (
        <p key={a.provider} className="error" role="alert">{a.site} · {a.error}</p>
      ))}
      {error && <p role="alert" className="error">{error}</p>}
      {!reading && !busy && !job && !invalid && (missing || !included.length) && (
        <p className="muted" role="status">
          {missing || !accounts.some((a) => a.loaded)
            ? 'Enter a username and load public games. Games stay in this browser.'
            : 'Select Lichess, Chess.com or both.'}
        </p>
      )}
      {job && !batch && !error && <p role="status">{status || 'Comparing saved games…'}</p>}
      {batch?.local && book && (
        <GameResults batch={{ ...batch, local: { ...batch.local, partial: partial.join(' ') } }}
          rep={book.rep} settings={book.settings} color={color} onChange={change}
          practicing={drill.practicing} onPractice={drill.start} />
      )}
    </>
  )
}
