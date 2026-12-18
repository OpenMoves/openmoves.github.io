import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Color } from '../pgn/types'
import type { Repertoire, RNode } from '../repertoire'
import type { PracticeSettings } from '../storage/slots'
import { lineText, localStamp, moveText, plural, sideName } from '../ui/format'
import { useWideLayout } from '../ui/boardColumns'
import { ExploreLines } from './StudyDialog'
import { GameMode } from './GameQuiz'
import { DepartureBoard } from './DepartureBoard'
import { OpponentDeviations, type BookPart } from './DeviationReview'
import type { DepartureGroup } from './departures'
import { filterGames, gameIssue, type CheckedGame, type GameCheck, type GameRow } from './gameCheck'
import { providers, type GameDates } from './gameSources'
import { EncounterSettings, ReplyWindowSettings, type EncounterSetting, type ReplyWindowSetting } from './ReviewOptions'
import { defaultEncounterLimit, recentPgn, type FileOrder } from './recent'
import { gameLabel, LoadingLabel, quizSequence, RecentEncounters, StartingBoard } from './reviewParts'
import type { PublicSummary } from './publicGames'
import type { ReviewResult } from './reviewGames'

export interface GameBatch {
  rows: GameRow[]
  player: string
  includeUnnamed: boolean
  source?: PublicSummary
  /** Saved accounts have already been filtered by their own usernames. */
  local?: ReviewResult & { label: string }
  history?: GameDates | null
  /** Opponent deviations instead of your own departures. Rows carry their scans. */
  opponent?: boolean
  /** Opponent deviations: the repertoire the rows were compared with. When it changes (a
   * response was added), the same games are compared again. */
  comparedWith?: Repertoire
  /** Opponent deviations from a PGN: its text, kept in this tab to compare it again. */
  pgn?: string
  quiz?: boolean
  quizOrder?: string[]
  order?: FileOrder
  // The original path and board stay fixed even when a transposition becomes
  // the newest game, the rank changes or more recent turns clear it.
  group?: DepartureGroup
  loading?: string
  detail?: CheckedGame
  // Browser Forward must not start a drill after a new import or player change.
  canResume?: boolean
}

/** An encounter: your move at a position in your repertoire. */
function outcome(result: GameCheck) {
  if (result.kind !== 'own' && result.kind !== 'prepared') return ''
  return (result.kind === 'own' ? 'You left prep · ' : 'In prep · ') + moveText(result.played)
}

/** Scrolls so a board ends on screen (its bottom at `edge`), never scrolling a warning or the results away. */
function fitBoard(edge: number, warning: Element | null | undefined, results: Element) {
  const overflow = edge + 12 - innerHeight
  const limit = (warning ?? results).getBoundingClientRect().top - 12
  if (overflow > 0 && limit > 0) window.scrollBy(0, Math.min(overflow, limit))
}

interface Props {
  batch: GameBatch
  /** Encounters per position: for a PGN in My deviations, and for Opponent deviations. */
  encounters?: EncounterSetting
  /** For opponent deviations. */
  replySetting?: ReplyWindowSetting
  parts?: BookPart[]
  onAdded?(): void
  color: Color
  settings: PracticeSettings
  rep: Repertoire
  practicing: boolean
  onPractice(): void
  onChange(batch: GameBatch): void
  onCancel?(): void
  onReset?(): void
  /** Saved games: what the review is missing, for the Partial label. */
  partial?: string
  /** Warnings and errors, shown below the board. */
  notices?: ReactNode
}

const summaryControls = (root: Element | null) =>
  root ? Array.from(root.querySelectorAll<HTMLElement>('button, select, input, textarea, a[href], summary, [tabindex]')) : []

export function GameResults({
  batch, encounters, replySetting, parts, onAdded, rep, color, settings, onChange, onReset, onCancel, practicing, onPractice,
  ...props
}: Props) {
  const partial = batch.source?.partial ?? props.partial
  const { rows, player, includeUnnamed, detail, local, order, loading } = batch
  const source = batch.source ?? local
  const opponent = !!batch.opponent && !local && !!replySetting
  const [line, setLine] = useState<RNode | null>(null)
  // Results compared before an addition are compared again once the repertoire reloads.
  const [added, setAdded] = useState<{ message: string; against?: Repertoire }>()
  const quiz = !!batch.quiz && !practicing
  const single = !source && rows.length === 1
  const { names, unnamed } = useMemo(() => {
    if (source || single) return { names: [], unnamed: 0 }
    const players = new Map<string, { name: string; count: number }>()
    let unnamed = 0
    for (const row of rows) {
      if (gameIssue(row)) continue
      if (!row.white && !row.black) {
        unnamed++
        continue
      }
      for (const name of [row.white, row.black]) {
        const key = name.toLowerCase()
        const p = players.get(key)
        if (p) p.count++
        else players.set(key, { name, count: 1 })
      }
    }
    const names = [...players.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    return { names, unnamed }
  }, [rows, source, single])
  const { checked, skipped } = useMemo(
    () => local ? { checked: local.rows, skipped: [] } : single && rows[0].result
      ? { checked: [{ ...rows[0], result: rows[0].result }], skipped: [] }
      : filterGames(rows, color, player, includeUnnamed),
    [rows, color, player, includeUnnamed, single, local],
  )
  const count = source?.checked ?? checked.length
  const pgn = useMemo(
    () => !opponent && !source && checked.length ? recentPgn(checked, order, encounters?.limit) : undefined,
    [opponent, source, checked, order, encounters?.limit],
  )
  const summary = source?.recent ?? pgn?.summary
  const groups = useMemo(
    () => opponent ? [] : summary?.groups ?? [],
    [summary, opponent],
  )
  const sequence = quiz && batch.quizOrder ? quizSequence(groups, batch.quizOrder, (group) => group.key) : groups
  const index = batch.group ? sequence.findIndex((group) => group.key === batch.group?.key) : 0
  const selected = sequence[index] ?? batch.group
  const displayed = sequence[index]?.encounters ?? []
  useLayoutEffect(() => {
    if (!batch.loading || !selected) return
    const order = batch.quizOrder
    const changed = batch.quiz && (order?.length !== sequence.length || sequence.some((group, i) => group.key !== order[i]))
    if (changed || !batch.group) onChange({
      ...batch, group: batch.group ?? selected,
      quizOrder: changed ? sequence.map((group) => group.key) : order,
    })
  }, [batch, selected, onChange, sequence])
  const wide = useWideLayout()
  const header = useRef<HTMLDivElement>(null)
  const active = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLHeadingElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const previous = useRef({ detail, practicing, line })
  useEffect(() => {
    // Leave focus and scroll alone if a board control is already active.
    if (local) return
    if (header.current?.closest('.game-results')?.contains(document.activeElement)) return
    window.scrollTo(0, 0)
    ;(summaryBelow ? panel.current : header.current)?.focus({ preventScroll: true })
    // Fit the first board without scrolling a cancellation warning offscreen.
    const board = panel.current?.querySelector('.analysis-board, .deviation-board .position-diagram')
    const bottom = panel.current?.querySelector('.game-quiz .departure-info')
    if (board) {
      const edge = Math.max(board.getBoundingClientRect().bottom, bottom?.getBoundingClientRect().bottom ?? 0)
      fitBoard(edge, header.current?.parentElement?.querySelector('.warn'), panel.current!)
    }
  }, [])
  useLayoutEffect(() => {
    const before = previous.current
    previous.current = { detail, practicing, line }
    if (detail === before.detail && practicing === before.practicing && line === before.line) return
    if (!detail && before.detail && !before.practicing) return
    if (!practicing && !line && detail && before.practicing) {
      active.current?.focus({ preventScroll: true })
    } else {
      panel.current?.focus({ preventScroll: true })
    }
    const box = panel.current?.getBoundingClientRect()
    if (box && (box.top < 0 || box.top > innerHeight * 0.35)) panel.current?.scrollIntoView({ block: 'start' })
  }, [detail, practicing, line])

  function open(game: CheckedGame) {
    setLine(null)
    const { result } = game
    const group = result.kind === 'own' || result.kind === 'prepared'
      ? groups.find((g) => g.key === result.position.key)
      : batch.group
    onChange({ ...batch, group, detail: game })
  }

  function closeGame() {
    active.current?.focus()
    onChange({ ...batch, detail: undefined })
  }

  function change(next: GameBatch) {
    setLine(null)
    onChange(next)
  }

  // A new batch can renumber games without changing which one is open.
  const openDetail = detail && local ? displayed.find(g => sameVisit(g, detail)) ?? detail : detail
  const game = quiz ? undefined : openDetail
  const extra = !practicing && !quiz && line ? (
    <section className="card study-panel game-extra">
      <button className="link" onClick={() => setLine(null)}>← Back to game</button>
      <ExploreLines view={{ node: line, chapter: line.chapters[0] }} rep={rep} color={color} settings={settings} />
    </section>
  ) : null
  const waiting = !player && !includeUnnamed && (names.length > 0 || unnamed > 0)
  // Below the widest layout the board comes first and the summary follows it, in the page and
  // for the keyboard (boardLayout.css).
  const reviewing = opponent ? !waiting && (count > 0 || !!loading) : !!selected
  const summaryBelow = local || (!wide && reviewing)
  // Choosing a position can move the summary after the board, which replaces its controls, such
  // as the file order a phone user just changed. Give focus back to the same control.
  const summaryRoot = useRef<HTMLDivElement>(null)
  const summaryFocus = useRef<number | null>(null)
  const wasBelow = useRef(summaryBelow)
  useLayoutEffect(() => {
    if (wasBelow.current === summaryBelow) return
    wasBelow.current = summaryBelow
    const index = summaryFocus.current
    if (index === null || index < 0 || (document.activeElement && document.activeElement !== document.body)) return
    summaryControls(summaryRoot.current)[index]?.focus({ preventScroll: true })
  }, [summaryBelow])
  // Opponent deviations: the board can first appear after a name is chosen or as games
  // arrive. Fit it once, like the first board above, without scrolling past the results.
  const fitted = useRef(false)
  const boardShown = opponent && !waiting && count > 0
  useLayoutEffect(() => {
    if (!boardShown || fitted.current) return
    const board = panel.current?.querySelector('.deviation-board .position-diagram')
    if (!board) return
    fitted.current = true
    fitBoard(board.getBoundingClientRect().bottom, header.current?.parentElement?.querySelector('.warn'), panel.current!)
  })
  const issues = waiting ? skipped.filter(({ game }) => gameIssue(game)) : skipped
  const excluded = source ? source.received - count : issues.length
  const noPosition = !count ? `No games could be checked as ${sideName(color)}${opponent ? ' for these dates' : ''}.`
    : summary?.encounters ? summary.limit === 1
      ? 'No deviations in the latest encounter at each position.'
      : `No deviations in the latest encounters (up to ${summary.limit} per position).`
    : 'No turns with a prepared move were found in the checked games.'
  const summaryCard = (
    <div className="card study-panel game-summary-card" ref={summaryRoot}
      onFocus={(e) => { summaryFocus.current = summaryControls(e.currentTarget).indexOf(e.target as HTMLElement) }}
      onBlur={(e) => {
        // Moving the card removes the control in use; focus going elsewhere leaves it in place.
        const control = e.target
        queueMicrotask(() => { if (control.isConnected) summaryFocus.current = null })
      }}>
      <div className="game-summary" tabIndex={-1} ref={header}>
        <strong>
          {local ? local.label : batch.source ? providers[batch.source.query.provider] + ' · ' + player : plural(rows.length, 'game') + ' in PGN'}
        </strong>
        {loading && onCancel ? (
          <button className="btn" onClick={onCancel}>Cancel</button>
        ) : !practicing && onReset && (
          <button className="link" onClick={onReset}>
            {source ? 'Change search' : 'Check another PGN'}
          </button>
        )}
      </div>
      {!practicing && !local && (
        <GameMode quiz={quiz} onChange={(quiz) => change({
          ...batch, quiz, group: selected, quizOrder: undefined, detail: undefined, canResume: false,
        })} />
      )}
      {source && (
        <p role="status" className="game-counts">
          <LoadingLabel loading={loading} />
          {source.received} processed · {count} checked{!excluded && ' · 0 skipped'}
        </p>
      )}
      {!practicing && names.length > 0 && (
        <label className="game-player">
          Your player name
          <select value={player} onChange={(e) => change({ rows, opponent: batch.opponent, quiz, player: e.target.value, includeUnnamed })}>
            <option value="">Choose your name</option>
            {names.map(({ name }) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      {!practicing && unnamed > 0 && (
        <label className="check">
          <input
            type="checkbox"
            checked={includeUnnamed}
            onChange={(e) => change({ rows, opponent: batch.opponent, quiz, player, includeUnnamed: e.target.checked })}
          />
          I played {sideName(color)} in {unnamed === 1 ? 'the game' : 'all ' + unnamed + ' games'} without player names
        </label>
      )}
      {!waiting && !source && (
        <p role="status">
          {checked.length} checked{!excluded && ' · 0 skipped'}
          {!checked.length && player && ' · No games for this side'}
        </p>
      )}
      {!practicing && pgn?.tied && (
        <label className="game-player">
          {pgn.missing ? 'Some dates are missing. How is this file ordered?' : 'File order for tied dates'}
          <select
            value={order ?? (pgn.missing ? '' : 'oldest')}
            onChange={(e) => change({ rows, quiz, player, includeUnnamed, opponent: batch.opponent, order: e.target.value as FileOrder })}
          >
            {pgn.missing && <option value="" disabled>Choose order</option>}
            <option value="oldest">Oldest first</option>
            <option value="newest">Newest first</option>
          </select>
        </label>
      )}
      {excluded > 0 && (
        <details open={!waiting && !count}>
          <summary aria-label={`Skipped games (${excluded})`}>{excluded} skipped</summary>
          {source ? Object.entries(source.skipped).map(([reason, total]) => (
            <div key={reason} className="game-summary muted">
              <span>{reason}</span><span>{total}</span>
            </div>
          )) : (
            <div className="game-rows" tabIndex={0}>
              {issues.map(({ game, reason }) => (
                <div className="game-row" key={game.number}>
                  <span>{quiz ? 'Game ' + game.number : gameLabel(game)}</span>
                  <span className="muted">{quiz && game.error ? 'Invalid game' : reason}</span>
                </div>
              ))}
            </div>
          )}
        </details>
      )}
      {batch.source && !loading && !count && <p>{noPosition}</p>}
      {batch.source && opponent && (
        <span className="muted small">
          {batch.source.query.from} – {batch.source.query.to} UTC · {batch.source.query.provider === 'lichess' ? 'Start' : 'End'} dates
        </span>
      )}
      {batch.source?.savedAt && (
        <span className="muted small" title={'Saved ' + localStamp(batch.source.savedAt)}>
          {batch.source.openedLocally ? 'Saved copy · ' + localStamp(batch.source.savedAt) : 'Saved locally'}
        </span>
      )}
      {opponent && replySetting && !quiz && <ReplyWindowSettings {...replySetting} collapsed />}
      {encounters && (opponent || !source) && !practicing && !quiz && (
        <EncounterSettings limit={encounters.limit} onChange={limit => {
          encounters.onChange(limit)
          change({ rows, opponent: batch.opponent, quiz, player, includeUnnamed, order })
        }} />
      )}
      {opponent ? null : count > 0 && summary ? (
        <details className="game-method">
          <summary>Last {summary.limit} per position · {groups.length} flagged / {plural(summary.positions, 'position')}</summary>
          <p className="muted">
            Up to {plural(summary.limit, 'encounter')} per position, newest first. Includes repertoire moves.
            {batch.source && (batch.source.query.provider === 'lichess' ? ' Dates use game starts (UTC).' : ' Dates use game ends (UTC).')}
            {' '}Compared with your repertoire, not engine-scored.
          </p>
        </details>
      ) : count > 0 && <span className="muted small">Compared with your repertoire, not engine-scored.</span>}
      {pgn?.missing && order && <span className="muted small">Using file order for the whole PGN.</span>}
    </div>
  )
  // A search's own warnings and the added-move status also go below the board.
  const searchNotices = batch.source?.partial || batch.source?.cacheWarning || added ? (
    <div className="review-notices">
      {batch.source?.partial && <p role="alert" className="warn">Partial results. {batch.source.partial}</p>}
      {batch.source?.cacheWarning && <p className="warn" role="alert">{batch.source.cacheWarning}</p>}
      {added && (
        <p role="status" className="review-notice">
          {added.message}{' '}
          {!batch.comparedWith ? <>
            The results here were checked before this change.{' '}
            {source ? 'Update the games' : 'Check the PGN again'} to count it.
          </> : batch.comparedWith === added.against ? 'Updating the results…'
            : 'The games here were compared again with the updated repertoire.'}{' '}
          <button className="link" onClick={() => setAdded(undefined)}>Dismiss</button>
        </p>
      )}
    </div>
  ) : null
  const notices = props.notices && searchNotices ? <>{props.notices}{searchNotices}</> : props.notices ?? searchNotices
  return (
    <div className="study-panel game-results" data-quiz={quiz || undefined}>
      {!summaryBelow && summaryCard}
      <div className="analysis-panel" ref={panel} tabIndex={-1}>
        {opponent ? (
          waiting ? <p role="status">Choose your player name to find opponent deviations.</p>
            : !count && !loading ? null
            : <OpponentDeviations rows={checked} color={color} window={replySetting!.window} quiz={quiz}
                limit={encounters?.limit ?? defaultEncounterLimit} settings={settings}
                loading={loading} partial={partial} notices={notices} parts={parts ?? []} onAdded={(message) => {
                  setAdded({ message, against: batch.comparedWith })
                  onAdded?.()
                }} />
        ) : selected ? (
          <DepartureBoard
            groups={sequence}
            encounterLimit={summary?.limit}
            quiz={quiz}
            index={index}
            color={color}
            settings={settings}
            practicing={practicing}
            loading={!!loading}
            anchor={batch.group ?? selected}
            partial={partial}
            notices={notices}
            detail={game}
            score={game && (
              <>
                {summary && detail && !displayed.some((visit) => sameVisit(visit, detail)) && (
                  <p className="muted">{summary.limit === 1 ? 'This is no longer the latest turn here.'
                    : `This turn is now outside the last ${summary.limit} encounters.`}</p>
                )}
                <GameDetail game={game} onClose={detail && closeGame} />
              </>
            )}
            onMatches={() => {
              onChange({ ...batch, detail: undefined })
              list.current?.focus()
              list.current?.scrollIntoView({ block: 'start' })
            }}
            onPractice={onPractice}
            onView={setLine}
            onSelect={(group) => change({ ...batch, group, detail: undefined })}
          >
            {extra}
          </DepartureBoard>
        ) : extra ?? (local ? (
          <StartingBoard color={color} settings={settings} notices={notices}>{loading ? 'No deviations found so far. Still checking games…' : noPosition}</StartingBoard>
        ) : loading ? (
          <p role="status">No deviations found so far. Still checking games…</p>
        ) : count > 0 && summary && <p role="status">{noPosition}</p>)}
      </div>
      {/* Without a board here, the notices still show, after the results. */}
      {!(opponent ? !waiting && (count > 0 || !!loading) : selected || (!extra && local)) && notices}
      {summaryBelow && summaryCard}
      {!practicing && !quiz && !opponent && !!displayed.length && !(single && !selected) && (
        <RecentEncounters count={displayed.length} headingRef={list} label="Game results">
          {displayed.map((game) => (
            <button
              key={(local ? game.sourceId : game.number) + '-' + ('ply' in game.result ? game.result.ply : '')}
              className="game-row"
              ref={sameVisit(game, detail) ? active : null}
              aria-pressed={sameVisit(game, detail)}
              onClick={() => open(game)}
            >
              <span>{gameLabel(game)}</span>
              <strong>{outcome(game.result)} →</strong>
            </button>
          ))}
        </RecentEncounters>
      )}
    </div>
  )
}

function sameVisit(game: CheckedGame, selected?: CheckedGame) {
  if (!selected) return false
  const same = game.sourceId ? game.sourceId === selected.sourceId : game.number === selected.number
  return same && (!('ply' in game.result) ||
    ('ply' in selected.result && game.result.ply === selected.result.ply))
}

/** One of your turns at the position on the board, in one game. */
function GameDetail({ game, onClose }: { game: CheckedGame; onClose?: () => void }) {
  const { result } = game
  if (result.kind !== 'own' && result.kind !== 'prepared') return null
  const { played, ply, moves } = result
  return (
    <section className="selected-game">
      <div className="game-summary">
        {onClose && <button className="link" onClick={onClose}>← Back to games</button>}
        <span className="muted">{gameLabel(game)}</span>
      </div>
      <div role="status">
        <h3>You played {moveText(played)}</h3>
        <p>{result.kind === 'prepared' ? 'In your current repertoire.' : 'This move is outside your current repertoire.'}</p>
      </div>
      <div className="game-score" tabIndex={0}>
        {lineText(moves.slice(0, ply))} <strong>{moveText(played)}</strong> {lineText(moves.slice(ply + 1))}
      </div>
    </section>
  )
}
