import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { START_FEN, type Color } from '../pgn/types'
import { positionKey, type RNode } from '../repertoire'
import type { PracticeSettings } from '../storage/slots'
import type { BoardArrow } from '../ui/Board'
import { plainKey } from '../ui/NextButton'
import { moveText, plural, shortLineText, sideName } from '../ui/format'
import { Continuation, MoveEntry } from './Continuation'
import { QuizTurn } from './GameQuiz'
import { AnalysisTurn } from './Trainer'
import type { DepartureGroup } from './departures'
import type { CheckedGame, GameCheck } from './gameCheck'
import { ArrowSwitch, dateRange, gameDay, PositionDiagram, PositionNav, RankingCard, showRow } from './reviewParts'
import { unlockFor } from './sound'

interface Props {
  groups: DepartureGroup[]
  encounterLimit?: number
  index: number
  anchor: DepartureGroup
  loading: boolean
  color: Color
  settings: PracticeSettings
  practicing: boolean
  quiz: boolean
  partial?: string
  detail?: CheckedGame
  score: ReactNode
  children: ReactNode
  /** Warnings and errors, shown below the board and above the list. */
  notices?: ReactNode
  onSelect(group: DepartureGroup): void
  onMatches(): void
  onView(move: RNode): void
  onPractice(): void
}

function positionLabel(result: GameCheck, hideLine = false) {
  if (result.kind !== 'own' && result.kind !== 'prepared') return ''
  if (hideLine) return 'Move ' + result.played.moveNo
  if (result.ply) return shortLineText(result.moves.slice(0, result.ply))
  return result.position.key === positionKey(START_FEN) ? 'Starting position' : 'Game start · move ' + result.played.moveNo
}

export function DepartureBoard({
  groups, encounterLimit, index, anchor, loading, color, settings, practicing, quiz, partial, detail, score, children,
  notices, onSelect, onMatches, onView, onPractice,
}: Props) {
  const panel = useRef<HTMLElement>(null)
  const active = useRef<HTMLButtonElement>(null)
  const [attempt, setAttempt] = useState(0)
  const [typed, setTyped] = useState(false)
  const [arrowsVisible, setArrowsVisible] = useState(true)
  const [keyboardOpen, setKeyboardOpen] = useState(false)
  // Where wide layouts show the analysis: the top of the list right of the board.
  const [engineSlot, setEngineSlot] = useState<HTMLDivElement | null>(null)
  const entry = practicing ? undefined : { open: keyboardOpen, setOpen: setKeyboardOpen }
  const retired = index < 0
  const group = groups[index] ?? anchor
  const { result } = detail ?? anchor.games[0]
  const visits = group.encounters
  const last = index === groups.length - 1

  useLayoutEffect(() => showRow(active.current, true), [group.key, index, practicing])

  function select(next: number, keyboard = false) {
    if (!groups[next]) return
    const typing = typed && document.activeElement === document.body
    setTyped(false)
    onSelect(groups[next])
    requestAnimationFrame(() => {
      if (keyboard) active.current?.focus()
      else {
        if (typing) panel.current?.querySelector<HTMLInputElement>('.analysis-move input')?.focus({ preventScroll: true })
        const top = panel.current?.getBoundingClientRect().top
        if (top != null && (top < 0 || top > innerHeight * 0.35)) panel.current?.scrollIntoView({ block: 'start' })
      }
    })
  }

  const navigate = useEffectEvent((event: KeyboardEvent) => {
    if (!plainKey(event) || event.repeat) return
    const target = event.target instanceof HTMLElement ? event.target : null
    const inList = !!target?.closest('.departure-groups')
    if (target?.closest('input, textarea, select, summary, .promote, .context, .game-score, .checked-games, details') || target?.isContentEditable) return
    if (!inList && (children || (target && target !== document.body && !target.closest('.game-results')))) return
    if (practicing && event.key === 'Escape' && !event.repeat) {
      window.history.back()
      return
    }
    // Only ranked rows use arrows to move focus. Elsewhere the visible
    // position Next button owns forward navigation.
    if (!inList && (event.key === 'ArrowRight' || event.key === 'ArrowDown')) return
    const positions = {
      ArrowUp: index - 1, ArrowLeft: index - 1, ArrowDown: index + 1, ArrowRight: index + 1,
      Home: 0, End: groups.length - 1,
    }
    if (!Object.hasOwn(positions, event.key)) return
    event.preventDefault()
    select(positions[event.key as keyof typeof positions], inList)
  })
  useEffect(() => {
    const handler = (event: KeyboardEvent) => navigate(event)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  if (result.kind !== 'own' && result.kind !== 'prepared') return null
  const { played, prepared, moves, ply } = result
  const arrows = new Map<string, BoardArrow>()
  if (!quiz && !practicing) {
    for (const { result: game } of detail ? [detail] : retired ? [] : group.games) {
      if (game.kind !== 'own') continue
      const { from, to } = game.played
      arrows.set(from + to, { key: from + to, from, to, tone: 'played' })
    }
    for (const { from, to } of prepared)
      arrows.set(from + to, { key: from + to, from, to, tone: 'keep' })
  }

  const sound = () => unlockFor(settings)

  const toolbar = (
    <>
      <div className="game-summary">
        <span className="badge reason-new">Unscored</span>
        {practicing ? (
          <button className="link" onClick={() => window.history.back()}>Return to results</button>
        ) : !retired && (
          <button
            className="link"
            onClick={onMatches}
            aria-label={visits
              ? 'Show ' + plural(visits.length, 'encounter') + ', ' + plural(group.games.length, 'deviation')
              : 'Show ' + plural(group.games.length, 'matching game')}
          >
            {visits
              ? plural(group.games.length, 'deviation') + ' in ' + plural(visits.length, 'encounter')
              : plural(group.games.length, 'game')} ↓
          </button>
        )}
      </div>
      {retired && <p role="status" className="muted">
        No longer flagged. {encounterLimit === 1 ? 'Your latest move here was in prep.'
          : `Your last ${encounterLimit} moves here were in prep.`}
      </p>}
    </>
  )
  function replay() {
    setTyped(false)
    setAttempt(attempt + 1)
  }

  return (
    <section
      ref={panel}
      className={quiz ? 'departure-board game-quiz' : 'departure-board'}
      aria-label={quiz ? 'Repertoire quiz' : 'Your repertoire deviations'}
    >
      {children || (
        <>
          <PositionNav label={retired ? 'Unranked' : `Position ${index + 1} of ${groups.length}`} positionKey={group.key}
            index={index} last={last} onSelect={select} />
          {quiz ? (
            <QuizTurn
              key={group.key + '/' + attempt}
              fen={result.position.fen}
              color={color}
              prepared={prepared}
              settings={settings}
              loading={loading}
              last={last}
              onTyped={() => setTyped(true)}
              entry={{ open: keyboardOpen, setOpen: setKeyboardOpen }}
              onNext={() => select(index + 1)}
              onRestart={!groups.length ? undefined : () => {
                replay()
                select(0)
              }}
            />
          ) : <AnalysisTurn
            key={[group.key, detail?.sourceId ?? detail?.number, detail && ply, practicing, attempt].join('/')}
            loading={loading}
            prepared={prepared}
            previous={moves[ply - 1]}
            color={color}
            settings={settings}
            practicing={practicing}
            onNext={() => {
              // Inspecting a particular game pins it until the player navigates.
              if (!detail) select(index + 1)
            }}
          >
            {({ board, fen, path, feedback, busy, done, continuation, play }) => continuation ? (
              <Continuation
                start={continuation}
                moveNo={played.moveNo}
                color={color}
                settings={settings}
                practicing={practicing}
                engineSlot={engineSlot}
                toolbar={toolbar}
                keyboard={typed}
                entry={entry}
                feedback={feedback}
                onReplay={replay}
                onPractice={onPractice}
              />
            ) : (
              <>
                <PositionDiagram area={practicing ? 'drill' : 'analysis'} fen={fen} color={color} slot={engineSlot} onSound={sound}
                  label={`${retired ? 'Unranked' : 'Position ' + (index + 1)}, ${sideName(color)} to move · ${positionLabel(result)}`}
                  board={board} arrows={!practicing && !busy && arrowsVisible ? [...arrows.values()] : null}>
                  {practicing && path}
                </PositionDiagram>
                <section className="card study-panel departure-info">
                  <div className="position-tools">
                    {toolbar}
                    {!practicing && !busy && <ArrowSwitch on={arrowsVisible} onToggle={() => setArrowsVisible(!arrowsVisible)} />}
                  </div>
                  <div className="analysis-feedback" aria-live="polite">{feedback}</div>
                  {done ? (
                    <>
                      <p className="muted">End of saved line.</p>
                      <button className="btn" onClick={replay}>Play again</button>
                    </>
                  ) : (
                    <MoveEntry
                      entry={entry}
                      fen={result.position.fen}
                      busy={busy}
                      onPlay={(move) => {
                        sound()
                        setTyped(true)
                        play(move)
                      }}
                    />
                  )}
                  {!practicing && (
                    <>
                      {score || (!retired && (
                        <>
                          <p className="muted">{positionLabel(result)}{visits && ' · ' + dateRange(visits)}</p>
                          <div className="departure-moves">
                            <span>{visits ? 'Off prep' : 'You played'}</span>
                            {group.moves.map(({ san, count }) => (
                              <strong key={san}>{moveText({ ...played, san })} <span className="muted">×{count}</span></strong>
                            ))}
                          </div>
                        </>
                      ))}
                      <div className="departure-moves prepared">
                        <span>Prepared</span>
                        {prepared.map((move) => (
                          <button key={move.id} className="link" onClick={() => onView(move)}>
                            {moveText({ ...played, san: move.san })} →
                          </button>
                        ))}
                      </div>
                      <button className="btn practice-position" onClick={onPractice}>Practice this position</button>
                    </>
                  )}
                </section>
              </>
            )}
          </AnalysisTurn>}
        </>
      )}
      {notices && <div className="board-notices">{notices}</div>}

      {!quiz && (
        <RankingCard heading="Deviations" loading={loading} partial={partial} slot={setEngineSlot}
          order={visits ? 'Most deviations first' : 'Most games first'}
          rows={groups.map(({ key, games, encounters }, i) => (
            <button
              key={key}
              className="game-row"
              ref={i === index ? active : null}
              aria-pressed={i === index && !children}
              tabIndex={i === Math.max(index, 0) ? 0 : -1}
              onClick={() => select(i)}
            >
              <span className="muted">{i + 1}.</span>
              <span>
                <span className="position-label">{positionLabel(games[0].result, practicing)}</span>
                {encounters && (
                  <span className="position-dates muted small">
                    <span>Last deviation · </span><span>{gameDay(games[0])}</span>
                  </span>
                )}
              </span>
              <strong>{encounters ? games.length + ' of ' + encounters.length : plural(games.length, 'game')}</strong>
            </button>
          ))}>
          {!groups.length && <p>No positions are currently flagged.</p>}
          <p className="muted small">
            {encounterLimit ? `Deviations in up to ${plural(encounterLimit, 'encounter')} per position.` : 'First deviations from your prep.'}
          </p>
        </RankingCard>
      )}
    </section>
  )
}
