// Practice: random positions from the selected repertoire and scope. The
// prepared move stays hidden until you answer or ask for it. Unscored: no
// progress callback is mounted here, so the Study schedule never changes.

import { Button } from '@mantine/core'
import type { Move } from 'chess.js'
import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react'
import { TrainingBoard } from '../board/TrainingBoard'
import type { PracticeDoc, StudyPosition } from '../pages/actions'
import type { Color } from '../pgn/types'
import type { RNode } from '../repertoire'
import type { Slot } from '../storage/keys'
import type { PracticeSettings } from '../storage/slots'
import { BoardPanel, EvalFrame } from '../ui/Evaluation'
import { moveText, plural, sideName } from '../ui/format'
import { LineRow, useLookBack } from '../ui/LineNav'
import { answerArrows } from '../ui/moveArrows'
import { NextButton, useWaiting } from '../ui/NextButton'
import { MoveEntry } from './Continuation'
import type { Exercise } from './deck'
import { showBoard } from './ExploreLines'
import { questionNotes } from './notes'
import { nextDelay } from './playback'
import { missedKeys, quizAnswer, quizPositions, quizRound, quizTally, type QuizPosition, type QuizResult, type Random } from './quiz'
import { useReduceHere } from './ReduceHere'
import { playFor } from './sound'
import { StudyEnd, StudyPage } from './StudyParts'
import { PgnNotes } from './Trainer'
import { useAutoAdvance } from './useAutoAdvance'
import './gameQuiz.css'

export interface PracticeQuizProps {
  color: Color
  doc: PracticeDoc
  deck: Exercise[]
  settings: PracticeSettings
  saveFailed: boolean
  /** Tests pass a seeded generator. */
  random?: Random
  /** The switch between random positions and random lines. */
  ways?: ReactNode
  onSettings(settings: PracticeSettings): void
  /** Saves the moves kept at one position, then passes the new `doc` and `deck`. */
  onReduce(at: StudyPosition): Promise<void>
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
  const parts = [settings.maxMove == null ? 'All moves' : `Up to move ${settings.maxMove}`]
  if (titles.length > 1) {
    parts.push(settings.chapters ? `${settings.chapters.length} of ${plural(titles.length, 'chapter')}` : `All ${titles.length} chapters`)
  }
  return parts.join(' · ')
}

export function PracticeQuiz({ color, doc, deck, settings, saveFailed, random = Math.random, ways, onSettings, onReduce, onExit }: PracticeQuizProps) {
  const positions = useMemo(() => quizPositions(deck), [deck])
  const [round, setRound] = useState<Round>(() => ({
    id: 0,
    order: quizRound(positions.map((quiz) => quiz.key), random),
    index: 0,
    results: {},
    retry: false,
  }))
  // Reducing a position can take others out of the repertoire, and so out of the round.
  const there = new Set(positions.map((p) => p.key))
  if (!round.order.every((key) => there.has(key))) {
    const asked = round.order.slice(0, round.index).filter((key) => there.has(key))
    setRound({ ...round, order: round.order.filter((key) => there.has(key)), index: asked.length })
  }
  // Keyboard players keep the move field. Board players keep their scroll position.
  const [typing, setTyping] = useState(false)
  const key = round.order[round.index] as string | undefined
  const quiz = positions.find((p) => p.key === key)
  const tally = quizTally(round.order, round.results)
  const missed = missedKeys(round.order, round.results)
  // The keys are for the first button of the round's end.
  const NewRound = missed.length ? Button : NextButton

  useLayoutEffect(showBoard, [round.id, round.index])

  const record = (result: QuizResult) =>
    setRound((r) => (key === undefined || r.results[key] ? r : { ...r, results: { ...r.results, [key]: result } }))
  const next = () => setRound((r) => ({ ...r, index: r.index + 1 }))
  const restart = (keys: string[], retry: boolean) => {
    setRound((r) => ({ id: r.id + 1, order: quizRound(keys, random, r.order.at(-1)), index: 0, results: {}, retry }))
  }

  const cards = positions.length > 0 && (
    <section className="card drill-stats" aria-label="Practice round">
      <h2>
        {quiz ? `${round.retry ? 'Missed position' : 'Position'} ${round.index + 1} of ${round.order.length}`
          : plural(round.order.length, 'position') + ' practiced'}
      </h2>
      <div className="session-tally">
        <span><strong>{tally.correct}</strong> Correct</span>
        <span><strong>{tally.missed}</strong> Missed</span>
        <span><strong>{tally.left}</strong> Left</span>
      </div>
      <p className="muted">{scopeText(settings, doc.rep.titles)}</p>
      <p className="muted small">Unscored. Your Study schedule doesn’t change.</p>
      {saveFailed && <p className="warn">Couldn’t save your settings. Check your browser’s storage settings.</p>}
    </section>
  )
  return (
    <StudyPage doc={doc} settings={settings} onSettings={onSettings} practice ways={ways} onMode={onExit} cards={cards}>
      {quiz ? (
        <QuizQuestion
          key={round.id + '/' + round.index}
          quiz={quiz}
          color={color}
          titles={doc.rep.titles}
          settings={settings}
          slot={doc.slot}
          onReduce={onReduce}
          typing={typing}
          onTyped={setTyping}
          onResult={record}
          onNext={next}
        />
      ) : !positions.length ? <NothingToPractice color={color} settings={settings} onExit={onExit} /> : (
        <StudyEnd area="quiz" color={color} settings={settings}>
          <h2 id="quiz-end-title" tabIndex={-1}>
            {round.retry ? 'Retry complete' : 'Round complete'}
          </h2>
          <p role="status">
            {round.retry ? 'You retried ' : 'You practiced '}
            {plural(round.order.length, 'position')}: {tally.correct} correct on the first try, {tally.missed} missed.
          </p>
          <div className="row-actions session-actions">
            {missed.length > 0 && (
              <NextButton title="Retry" variant="filled" autoFocus onClick={() => restart(missed, true)}>
                Retry {plural(missed.length, 'missed position')} →
              </NextButton>
            )}
            <NewRound
              title="New round"
              variant={missed.length ? 'default' : 'filled'}
              autoFocus={!missed.length}
              onClick={() => restart(positions.map((p) => p.key), false)}
            >
              New round · {plural(positions.length, 'position')} →
            </NewRound>
            <Button variant="subtle" onClick={onExit}>
              Back to Learn
            </Button>
          </div>
        </StudyEnd>
      )}
    </StudyPage>
  )
}

/** The chosen depth and chapters have none of your moves. */
export function NothingToPractice({ color, settings, onExit }: Pick<PracticeQuizProps, 'color' | 'settings' | 'onExit'>) {
  return (
    <StudyEnd area="quiz" color={color} settings={settings}>
      <h2 id="quiz-end-title">Nothing to practice</h2>
      <p>
        {settings.chapters?.length === 0
          ? 'No chapters are selected. Pick at least one chapter in Learn.'
          : `No ${sideName(color)} moves in this selection. Choose a deeper max depth or other chapters in Learn.`}
      </p>
      <div className="row-actions">
        <NextButton title="Back to Learn" variant="filled" autoFocus onClick={onExit}>
          Back to Learn
        </NextButton>
      </div>
    </StudyEnd>
  )
}

type Answer =
  | { kind: 'ask' }
  | { kind: 'shown' }
  | { kind: 'wrong'; move: Move }
  | { kind: 'right'; move: Move; answer: RNode }

function QuizQuestion({ quiz, color, titles, settings, slot, onReduce, typing, onTyped, onResult, onNext }: {
  quiz: QuizPosition
  color: Color
  titles: string[]
  settings: PracticeSettings
  slot: Slot
  onReduce: PracticeQuizProps['onReduce']
  typing: boolean
  onTyped(typed: boolean): void
  onResult(result: QuizResult): void
  onNext(): void
}) {
  const [state, setState] = useState<Answer>({ kind: 'ask' })
  /** You have seen the answer, or missed it. */
  const [aided, setAided] = useState(false)
  const { item, position, accepted } = quiz
  const before = item.line.moves.slice(0, item.ply)
  const moveNo = item.move.moveNo
  const notation = (san: string) => moveText({ san, color, moveNo })
  const answers = accepted.map((move) => notation(move.san)).join(' or ')
  const solved = state.kind === 'right' ? quiz.items.find((exercise) => exercise.move === state.answer) : undefined
  const notes = solved ? questionNotes(solved, settings.chapters) : []
  const explanation = notes.map((note) => note.text).join(' ')
  const chapter = state.kind === 'right' && titles.length > 1 ? titles[(solved ?? item).chapter] : null
  const others = state.kind === 'right' ? accepted.filter((move) => move !== state.answer) : []
  const played = state.kind === 'wrong' || state.kind === 'right' ? state : null

  function play(move: Move, typed: boolean) {
    if (played) return
    onTyped(typed)
    const answer = quizAnswer(quiz, move.lan)
    playFor(settings, move.san, !answer)
    // Only the first decision counts. A later correct move still leaves a miss.
    onResult(answer ? 'correct' : 'missed')
    if (answer) setState({ kind: 'right', move, answer })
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

  const reduce = useReduceHere({ area: 'quiz', slot, position, previous: before.at(-1), onSave: onReduce })
  const boardFen = reduce.board?.fen ?? played?.move.after ?? position.fen
  useWaiting(state.kind === 'ask')
  const { view, path, nav } = useLookBack({ start: item.line.start.fen, moves: state.kind === 'right' ? [...before, state.answer] : before }, boardFen)
  const fen = view?.board.fen ?? boardFen
  useAutoAdvance(
    state.kind === 'right' && settings.autoNext === true && !view ? nextDelay(settings.advanceDelay, true, explanation) : null,
    onNext,
  )

  return (
    <>
      <section className="drill-board" aria-label="Position">
        {/* Off by default and never saved, like every test board's evaluation. */}
        <EvalFrame area="quiz" fen={fen} orientation={color}>
          <TrainingBoard
            color={color}
            fen={boardFen}
            last={played?.move ?? before.at(-1)}
            mark={played ? { sq: played.move.to, tone: played.kind } : undefined}
            arrows={state.kind === 'shown' ? answerArrows(accepted[0]) : undefined}
            enabled={!played}
            settings={settings}
            onPlay={(move) => play(move, false)}
            {...reduce.board}
            {...view && { ...view.board, arrows: undefined }}
          />
        </EvalFrame>
        <LineRow nav={nav}>{path}</LineRow>
      </section>
      <BoardPanel area="quiz" fen={fen}>
        {reduce.card ?? <section className="card drill-task" aria-labelledby="quiz-heading">
          {chapter && (
            <div className="drill-context">
              <span title={chapter}>{chapter}</span>
            </div>
          )}
          <div className="quiz-feedback" role="status">
            {state.kind === 'ask' ? (
              <>
                <h2 id="quiz-heading">{sideName(color)} to move</h2>
                <p className="muted">Play your repertoire move.</p>
              </>
            ) : state.kind === 'shown' ? (
              <>
                <h2 id="quiz-heading">Answer · {answers}</h2>
                <p className="muted">Play it on the board, or continue.</p>
              </>
            ) : state.kind === 'wrong' ? (
              <>
                <h2 id="quiz-heading" className="quiz-wrong">
                  Incorrect · {notation(state.move.san)}
                </h2>
                <p>That move isn’t in your repertoire here.</p>
              </>
            ) : (
              <>
                <h2 id="quiz-heading" className="quiz-correct">
                  Correct · {notation(state.answer.san)}
                </h2>
                {others.length > 0 && (
                  <p>Also in your repertoire · {others.map((move) => notation(move.san)).join(' or ')}</p>
                )}
                {aided && <p className="muted">Counted as missed for this round.</p>}
              </>
            )}
          </div>
          {explanation && <PgnNotes notes={notes} />}
          {!played && (
            <MoveEntry key={state.kind} fen={position.fen} busy={false} autoFocus={typing && state.kind === 'ask'} onPlay={(move) => play(move, true)} />
          )}
          <div className="row-actions">
            {state.kind === 'ask' && (
              <Button onClick={show}>
                Show answer
              </Button>
            )}
            {state.kind === 'wrong' && (
              <>
                <NextButton title="Try again" variant="filled" autoFocus={typing} onClick={() => setState({ kind: 'ask' })}>
                  Try again
                </NextButton>
                <Button onClick={show}>
                  Show answer
                </Button>
              </>
            )}
            {state.kind !== 'ask' && (
              <NextButton
                suspended={state.kind === 'wrong'}
                variant={state.kind === 'wrong' ? 'default' : 'filled'}
                autoFocus={typing && state.kind !== 'wrong'}
                onClick={onNext}
              >
                Next →
              </NextButton>
            )}
            {state.kind === 'shown' && accepted.length > 1 && reduce.button}
          </div>
        </section>}
      </BoardPanel>
    </>
  )
}
