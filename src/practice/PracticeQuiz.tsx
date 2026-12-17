// Practice: random positions from the selected repertoire and scope. The
// prepared move stays hidden until you answer or ask for it. Unscored: no
// progress callback is mounted here, so the Study schedule never changes.

import type { Move } from 'chess.js'
import { useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { TrainingBoard } from '../board/TrainingBoard'
import type { PracticeDoc } from '../pages/actions'
import type { Color } from '../pgn/types'
import type { RNode } from '../repertoire'
import { routeHref } from '../router'
import type { PracticeSettings } from '../storage/slots'
import { Footer, ToolNav } from '../ui/Chrome'
import { EngineArea, EvalFrame } from '../ui/Evaluation'
import { lineText, moveText, plural, sideName } from '../ui/format'
import { Logo } from '../ui/Logo'
import { NextButton } from '../ui/NextButton'
import { MoveEntry } from './Continuation'
import type { Exercise } from './deck'
import { questionNotes } from './notes'
import { nextDelay } from './playback'
import { missedKeys, quizAnswer, quizPositions, quizRound, quizTally, type QuizPosition, type QuizResult, type Random } from './quiz'
import { playMove, unlockAudio } from './sound'
import { SoundToggle } from './Trainer'
import { useAutoAdvance } from './useAutoAdvance'
import './gameQuiz.css'

interface Props {
  color: Color
  doc: PracticeDoc
  deck: Exercise[]
  settings: PracticeSettings
  saveFailed: boolean
  /** Tests pass a seeded generator. */
  random?: Random
  onSettings(settings: PracticeSettings): void
  onExit(): void
}

interface Round {
  id: number
  order: string[]
  index: number
  /** First-try result per position. Retries never overwrite it. */
  results: Record<string, QuizResult>
  retry: boolean
}

/** Depth and chapters, as chosen in Study. */
export function scopeText(settings: PracticeSettings, titles: string[]): string {
  const parts = [settings.maxMove == null ? 'Whole lines' : `Up to move ${settings.maxMove}`]
  if (titles.length > 1) {
    parts.push(settings.chapters ? `${settings.chapters.length} of ${plural(titles.length, 'chapter')}` : `All ${titles.length} chapters`)
  }
  return parts.join(' · ')
}

export function PracticeQuiz({ color, doc, deck, settings, saveFailed, random = Math.random, onSettings, onExit }: Props) {
  const positions = useMemo(() => quizPositions(deck), [deck])
  const byKey = useMemo(() => new Map(positions.map((quiz) => [quiz.key, quiz])), [positions])
  const [round, setRound] = useState<Round>(() => ({
    id: 0,
    order: quizRound(positions.map((quiz) => quiz.key), random),
    index: 0,
    results: {},
    retry: false,
  }))
  // Keyboard players keep the move field. Board players keep their scroll position.
  const [typing, setTyping] = useState(false)
  const main = useRef<HTMLElement>(null)
  const key = round.order[round.index] as string | undefined
  const quiz = key === undefined ? undefined : byKey.get(key)
  const tally = quizTally(round.order, round.results)
  const missed = missedKeys(round.order, round.results)
  const sound = settings.sound !== false

  useLayoutEffect(() => {
    // On a phone the board sits above the answer. Bring it back for the next position.
    const board = main.current?.querySelector('.drill-board')
    if (board && board.getBoundingClientRect().top < 0) board.scrollIntoView({ block: 'start' })
  }, [round.id, round.index])

  const record = (result: QuizResult) =>
    setRound((r) => (key === undefined || r.results[key] ? r : { ...r, results: { ...r.results, [key]: result } }))
  const next = (event?: MouseEvent) => {
    // A keyboard press on Next (or its shortcut) continues in the move field.
    if (event?.detail === 0) setTyping(true)
    setRound((r) => ({ ...r, index: r.index + 1 }))
  }
  const restart = (keys: string[], retry: boolean) => {
    setRound((r) => ({ id: r.id + 1, order: quizRound(keys, random, r.order.at(-1)), index: 0, results: {}, retry }))
  }

  return (
    <div
      className="trainer practice-quiz"
      onPointerDownCapture={() => {
        if (sound) unlockAudio(settings.soundSet)
      }}
    >
      <header className="topbar">
        <a className="brand small" href={routeHref({ page: 'practice', color: null })} aria-label="OpenMoves, back to your repertoires">
          <Logo size={24} />
          <span>OpenMoves</span>
        </a>
        <ToolNav page="practice" practice={routeHref({ page: 'practice', ...doc.slot, quiz: true })} />
        <div className="session-controls">
          <span className="side-chip">
            <svg viewBox="0 0 40 40" width="18" height="18" aria-hidden="true">
              <use href={`#op-${color}k`} />
            </svg>
            {sideName(color)}
          </span>
          <div className="top-actions">
            <SoundToggle settings={settings} onSettings={onSettings} />
            <button className="btn" onClick={onExit}>
              End practice
            </button>
          </div>
        </div>
      </header>

      <main ref={main} className={quiz ? 'drill-grid' : 'drill-grid session-end'}>
        {quiz ? (
          <>
            <QuizQuestion
              key={round.id + '/' + round.index}
              quiz={quiz}
              color={color}
              titles={doc.rep.titles}
              settings={settings}
              typing={typing}
              onTyped={setTyping}
              onResult={record}
              onNext={next}
            />
            <section className="card drill-stats" aria-label="Practice round">
              <h2>
                {round.retry ? 'Missed position' : 'Position'} {round.index + 1} of {round.order.length}
              </h2>
              <div className="session-tally">
                <span>
                  <strong>{tally.correct}</strong> Correct
                </span>
                <span>
                  <strong>{tally.missed}</strong> Missed
                </span>
                <span>
                  <strong>{tally.left}</strong> Left
                </span>
              </div>
              <p className="muted">{scopeText(settings, doc.rep.titles)}</p>
              <p className="muted small">Unscored. Your Study schedule doesn’t change.</p>
              {saveFailed && <p className="warn">Couldn’t save your settings. Check your browser’s storage settings.</p>}
            </section>
          </>
        ) : !positions.length ? (
          <section className="card drill-task quiz-end" aria-labelledby="quiz-end-title">
            <h1 id="quiz-end-title">Nothing to practice</h1>
            <p>
              {settings.chapters?.length === 0
                ? 'No chapters are selected. Pick at least one chapter in Study.'
                : `No ${sideName(color)} moves in this selection. Choose a deeper max depth or other chapters in Study.`}
            </p>
            <div className="row-actions">
              <button className="btn primary" autoFocus onClick={onExit}>
                Back to Study
              </button>
            </div>
          </section>
        ) : (
          <section className="card drill-task quiz-end" aria-labelledby="quiz-end-title">
            <h1 id="quiz-end-title" tabIndex={-1}>
              {round.retry ? 'Retry complete' : 'Round complete'}
            </h1>
            <p role="status">
              {round.retry ? 'You retried ' : 'You practiced '}
              {plural(round.order.length, 'position')}: {tally.correct} correct on the first try, {tally.missed} missed.
            </p>
            <div className="row-actions session-actions">
              {missed.length > 0 && (
                <button className="btn primary" autoFocus onClick={() => restart(missed, true)}>
                  Retry {plural(missed.length, 'missed position')} →
                </button>
              )}
              <button
                className={missed.length ? 'btn' : 'btn primary'}
                autoFocus={!missed.length}
                onClick={() => restart(positions.map((p) => p.key), false)}
              >
                New round · {plural(positions.length, 'position')} →
              </button>
              <button className="btn ghost" onClick={onExit}>
                Back to Study
              </button>
            </div>
          </section>
        )}
      </main>
      <Footer />
    </div>
  )
}

type Answer =
  | { kind: 'ask' }
  | { kind: 'shown' }
  | { kind: 'wrong'; move: Move }
  | { kind: 'right'; move: Move; answer: RNode; aided: boolean }

function QuizQuestion({ quiz, color, titles, settings, typing, onTyped, onResult, onNext }: {
  quiz: QuizPosition
  color: Color
  titles: string[]
  settings: PracticeSettings
  typing: boolean
  onTyped(typed: boolean): void
  onResult(result: QuizResult): void
  onNext(event?: MouseEvent): void
}) {
  const [state, setState] = useState<Answer>({ kind: 'ask' })
  const [aided, setAided] = useState(false)
  const { item, position, accepted } = quiz
  const before = item.line.moves.slice(0, item.ply)
  const previous = before.at(-1)
  const moveNo = item.move.moveNo
  const notation = (san: string) => moveText({ san, color, moveNo })
  const answers = accepted.map((move) => notation(move.san)).join(' or ')
  const solved = state.kind === 'right' ? quiz.items.find((exercise) => exercise.move === state.answer) : undefined
  const notes = solved ? questionNotes(solved, settings.chapters) : []
  const explanation = notes.map((note) => note.text).join(' ')
  const chapter = state.kind === 'right' && titles.length > 1 ? titles[(solved ?? item).chapter] : null
  const others = state.kind === 'right' ? accepted.filter((move) => move !== state.answer) : []

  useAutoAdvance(
    state.kind === 'right' && settings.autoNext === true ? nextDelay(settings.advanceDelay, true, explanation) : null,
    () => onNext(),
  )

  function play(move: Move, typed: boolean) {
    if (state.kind === 'wrong' || state.kind === 'right') return
    onTyped(typed)
    const answer = quizAnswer(quiz, move.lan)
    if (settings.sound !== false) void playMove(move.san, settings.soundSet, !answer, settings.volume)
    // Only the first decision counts. A later correct move still leaves a miss.
    onResult(answer ? 'correct' : 'missed')
    if (answer) setState({ kind: 'right', move, answer, aided })
    else {
      setAided(true)
      setState({ kind: 'wrong', move })
    }
  }

  function show() {
    onResult('missed')
    setAided(true)
    setState({ kind: 'shown' })
  }

  const board =
    state.kind === 'wrong' || state.kind === 'right'
      ? {
          fen: state.move.after,
          last: state.move,
          mark: { sq: state.move.to, tone: state.kind === 'right' ? ('right' as const) : ('wrong' as const) },
        }
      : { fen: position.fen, last: previous }
  const playable = state.kind === 'ask' || state.kind === 'shown'

  return (
    <>
      <section className="drill-board" aria-label="Position">
        {/* Off by default and never saved, like every test board's evaluation. */}
        <EvalFrame area="quiz" fen={board.fen} orientation={color}>
          <TrainingBoard
            color={color}
            fen={board.fen}
            last={board.last}
            mark={'mark' in board ? board.mark : undefined}
            arrow={state.kind === 'shown' ? accepted[0] : undefined}
            enabled={playable}
            coordinates={settings.coordinates}
            showLegalMoves={settings.showLegalMoves}
            highlightLastMove={settings.highlightLastMove}
            onPlay={(move) => play(move, false)}
          />
        </EvalFrame>
        <div className="drill-path">
          <span>{before.length ? lineText(before) : 'Starting position'}</span>
        </div>
      </section>
      <section className="card drill-task" aria-labelledby="quiz-heading">
        <EngineArea area="quiz" fen={board.fen} place="top" />
        <div className="drill-context">
          <span className="badge reason-recall">Practice</span>
          {chapter && <span title={chapter}>{chapter}</span>}
        </div>
        <div className="quiz-feedback" role="status">
          {state.kind === 'ask' ? (
            <>
              <h1 id="quiz-heading">{sideName(color)} to move</h1>
              <p className="muted">Play your repertoire move.</p>
            </>
          ) : state.kind === 'shown' ? (
            <>
              <h1 id="quiz-heading">Answer · {answers}</h1>
              <p className="muted">Play it on the board, or continue.</p>
            </>
          ) : state.kind === 'wrong' ? (
            <>
              <h1 id="quiz-heading" className="quiz-wrong">
                Incorrect · {notation(state.move.san)}
              </h1>
              <p>That move isn’t in your repertoire here.</p>
            </>
          ) : (
            <>
              <h1 id="quiz-heading" className="quiz-correct">
                Correct · {notation(state.answer.san)}
              </h1>
              {others.length > 0 && (
                <p>Also in your repertoire · {others.map((move) => notation(move.san)).join(' or ')}</p>
              )}
              {state.aided && <p className="muted">Counted as missed for this round.</p>}
            </>
          )}
        </div>
        {explanation && (
          <div className="context" role="group" aria-label="PGN comments" tabIndex={0}>
            {notes.map(({ label, text }) => (
              <p key={label}>
                <strong>{label}</strong> {text}
              </p>
            ))}
          </div>
        )}
        {playable && (
          <MoveEntry key={state.kind} fen={position.fen} busy={false} autoFocus={typing} onPlay={(move) => play(move, true)} />
        )}
        <div className="row-actions">
          {state.kind === 'ask' && (
            <button className="btn ghost" onClick={show}>
              Show answer
            </button>
          )}
          {state.kind === 'wrong' && (
            <>
              <button className="btn primary" autoFocus={typing} onClick={() => setState({ kind: 'ask' })}>
                Try again
              </button>
              <button className="btn" onClick={show}>
                Show answer
              </button>
            </>
          )}
          {state.kind !== 'ask' && (
            <NextButton
              className={state.kind === 'wrong' ? 'btn' : 'btn primary'}
              autoFocus={typing && state.kind === 'right'}
              onClick={(event) => onNext(event)}
            >
              Next →
            </NextButton>
          )}
        </div>
      </section>
    </>
  )
}
