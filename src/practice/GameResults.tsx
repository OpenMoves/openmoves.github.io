import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Color } from '../pgn/types'
import type { Repertoire, RNode } from '../repertoire'
import type { PracticeSettings } from '../storage/slots'
import { lineText, moveText, plural, sideName } from '../ui/format'
import { ExploreLines } from './StudyDialog'
import { DepartureBoard } from './DepartureBoard'
import type { DepartureGroup } from './departures'
import type { CheckedGame, GameCheck, GameRow } from './gameCheck'
import { gameLabel, LoadingLabel, quizSequence, RecentEncounters, StartingBoard } from './reviewParts'
import type { ReviewResult } from './reviewGames'

/** My deviations in the saved games, and what is open on the board. */
export interface GameBatch {
  rows: GameRow[]
  local: ReviewResult & { label: string }
  quiz?: boolean
  quizOrder?: string[]
  // The original path and board stay fixed even when a transposition becomes
  // the newest game, the rank changes or more recent turns clear it.
  group?: DepartureGroup
  loading?: string
  detail?: CheckedGame
  // Browser Forward must not start a drill after new games or a changed filter.
  canResume?: boolean
}

/** An encounter: your move at a position in your repertoire. */
function outcome(result: GameCheck) {
  if (result.kind !== 'own' && result.kind !== 'prepared') return ''
  return (result.kind === 'own' ? 'You left prep · ' : 'In prep · ') + moveText(result.played)
}

interface Props {
  batch: GameBatch
  color: Color
  settings: PracticeSettings
  rep: Repertoire
  practicing: boolean
  onPractice(): void
  onChange(batch: GameBatch): void
  /** What the review is missing, for the Partial label. */
  partial?: string
  /** Warnings and errors, shown below the board. */
  notices?: ReactNode
}

export function GameResults({ batch, rep, color, settings, onChange, practicing, onPractice, partial, notices }: Props) {
  const { detail, local, loading } = batch
  const [line, setLine] = useState<RNode | null>(null)
  const quiz = !!batch.quiz && !practicing
  const count = local.checked
  const summary = local.recent
  const groups = summary?.groups ?? []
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
  const active = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLHeadingElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const previous = useRef({ detail, practicing, line })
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

  // A new batch can renumber games without changing which one is open.
  const openDetail = detail && (displayed.find(g => sameVisit(g, detail)) ?? detail)
  const game = quiz ? undefined : openDetail
  const extra = !practicing && !quiz && line ? (
    <section className="card study-panel game-extra">
      <button className="link" onClick={() => setLine(null)}>← Back to game</button>
      <ExploreLines view={{ node: line, chapter: line.chapters[0] }} rep={rep} color={color} settings={settings} />
    </section>
  ) : null
  const excluded = local.received - count
  const noPosition = !count ? `No games could be checked as ${sideName(color)}.`
    : summary?.encounters ? summary.limit === 1
      ? 'No deviations in the latest encounter at each position.'
      : `No deviations in the latest encounters (up to ${summary.limit} per position).`
    : 'No turns with a prepared move were found in the checked games.'
  return (
    <div className="study-panel game-results" data-quiz={quiz || undefined}>
      <div className="analysis-panel" ref={panel} tabIndex={-1}>
        {selected ? (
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
            onSelect={(group) => {
              setLine(null)
              onChange({ ...batch, group, detail: undefined })
            }}
          >
            {extra}
          </DepartureBoard>
        ) : extra ?? (
          <StartingBoard color={color} settings={settings} notices={notices}>
            {loading ? 'No deviations found so far. Still checking games…' : noPosition}
          </StartingBoard>
        )}
      </div>
      {/* Without a board here, the notices still show, after the results. */}
      {!selected && extra && notices}
      <div className="card study-panel game-summary-card">
        <div className="game-summary">
          <strong>{local.label}</strong>
        </div>
        <p role="status" className="game-counts">
          <LoadingLabel loading={loading} />
          {local.received} processed · {count} checked{!excluded && ' · 0 skipped'}
        </p>
        {excluded > 0 && (
          <details open={!count}>
            <summary aria-label={`Skipped games (${excluded})`}>{excluded} skipped</summary>
            {Object.entries(local.skipped).map(([reason, total]) => (
              <div key={reason} className="game-summary muted">
                <span>{reason}</span><span>{total}</span>
              </div>
            ))}
          </details>
        )}
        {count > 0 && summary ? (
          <details className="game-method">
            <summary>Last {summary.limit} per position · {groups.length} flagged / {plural(summary.positions, 'position')}</summary>
            <p className="muted">
              Up to {plural(summary.limit, 'encounter')} per position, newest first. Includes repertoire moves.
              {' '}Compared with your repertoire, not engine-scored.
            </p>
          </details>
        ) : count > 0 && <span className="muted small">Compared with your repertoire, not engine-scored.</span>}
      </div>
      {!practicing && !quiz && !!displayed.length && (
        <RecentEncounters count={displayed.length} headingRef={list} label="Game results">
          {displayed.map((game) => (
            <button
              key={game.sourceId + '-' + ('ply' in game.result ? game.result.ply : '')}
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
