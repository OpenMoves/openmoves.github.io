import type { DrawShape } from '@lichess-org/chessground/draw'
import { Button } from '@mantine/core'
import type { Move } from 'chess.js'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { START_FEN, type Color } from '../pgn/types'
import { positionKey, uciOf, type RNode } from '../repertoire'
import type { PracticeSettings } from '../storage/slots'
import { arrow } from '../board/TrainingBoard'
import { moveText, plural, shortLineText, sideName } from '../ui/format'
import { Continuation } from './Continuation'
import { QuizTurn, type QuizVerdict } from './GameQuiz'
import { AnalysisTurn } from './Trainer'
import type { DepartureGroup } from './departures'
import type { CheckedGame, GameCheck } from './gameCheck'
import { dateRange, gameDay, PositionCard, PositionDiagram, RankingCard, showRow, usePositionKeys } from './reviewParts'
import { PositionNav } from '../ui/PositionNav'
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

/** My deviations: the positions where you left your repertoire, judged by your repertoire. */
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

  usePositionKeys({ index, total: groups.length, covered: !!children, practicing, select })

  if (result.kind !== 'own' && result.kind !== 'prepared') return null
  const { played, prepared, ply } = result
  const line = { start: result.start, moves: result.moves.slice(0, ply) }
  const arrows: DrawShape[] = []
  if (!quiz && !practicing && arrowsVisible) {
    // The move you left your repertoire with (the one you played most) and the prepared one. The card lists them all.
    const left = (detail ? [detail] : retired ? [] : group.games)
      .flatMap(({ result: game }) => (game.kind === 'own' ? [game.played] : []))
    const most = left.find((move) => move.san === group.moves[0]?.san) ?? left[0]
    if (most) arrows.push(arrow(most, 'red'))
    arrows.push(arrow(prepared[0], 'green'))
  }

  const sound = () => unlockFor(settings)
  // In the quiz, your repertoire's moves are right.
  const judge = (move: Move): QuizVerdict => prepared.some((reply) => uciOf(reply) === move.lan) ? { status: 'right' }
    : { status: 'wrong', note: <>In your repertoire · <strong>{prepared.map((reply) => reply.san).join(' or ')}</strong></> }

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
            aria-label={'Show ' + plural(visits.length, 'encounter') + ', ' + plural(group.games.length, 'deviation')}
          >
            {plural(group.games.length, 'deviation') + ' in ' + plural(visits.length, 'encounter')} ↓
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
            onPrev={index > 0 ? () => select(index - 1) : undefined} onNext={last ? undefined : () => select(index + 1)} />
          {quiz ? (
            <QuizTurn
              key={group.key + '/' + attempt}
              fen={result.position.fen}
              line={line}
              color={color}
              judge={judge}
              unscored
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
            previous={line.moves.at(-1)}
            color={color}
            settings={settings}
            practicing={practicing}
            arrows={practicing || arrowsVisible ? arrows : null}
            onNext={() => {
              // Inspecting a particular game pins it until the player navigates.
              if (!detail) select(index + 1)
            }}
          >
            {({ board, fen, path, feedback, busy, done, continuation, play }) => continuation ? (
              <Continuation
                start={continuation}
                line={line}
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
                  board={board} line={line}>
                  {practicing && path}
                </PositionDiagram>
                <PositionCard tools={toolbar} feedback={feedback} done={done} doneNote={<p className="muted">End of saved line.</p>}
                  onReplay={replay} entry={entry} fen={result.position.fen} busy={busy}
                  arrows={practicing ? undefined : { on: arrowsVisible, onToggle: () => setArrowsVisible(!arrowsVisible) }}
                  onPlay={(move) => {
                    sound()
                    setTyped(true)
                    play(move)
                  }}>
                  {!practicing && (
                    <>
                      {score || (!retired && (
                        <>
                          <p className="muted">{positionLabel(result)} · {dateRange(visits)}</p>
                          <div className="departure-moves">
                            <span>Off prep</span>
                            {group.moves.map(({ san, count }) => (
                              <strong key={san} className="off-prep">{moveText({ ...played, san })} <span className="muted">×{count}</span></strong>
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
                      <Button className="practice-position" onClick={onPractice}>Practice this position</Button>
                    </>
                  )}
                </PositionCard>
              </>
            )}
          </AnalysisTurn>}
        </>
      )}
      {notices && <div className="board-notices">{notices}</div>}

      {!quiz && (
        <RankingCard heading="Deviations" loading={loading} partial={partial} slot={setEngineSlot} order="Most deviations first"
          rows={groups.map(({ key, games, encounters }) => ({
            key, label: positionLabel(games[0].result, practicing), last: 'Last deviation', day: gameDay(games[0]),
            count: games.length + ' of ' + encounters.length,
          }))}
          index={index} pressed={!children} activeRef={active} onSelect={(i) => select(i)}>
          {!groups.length && <p>No positions are currently flagged.</p>}
          {encounterLimit && <p className="muted small">Deviations in up to {plural(encounterLimit, 'encounter')} per position.</p>}
        </RankingCard>
      )}
    </section>
  )
}
