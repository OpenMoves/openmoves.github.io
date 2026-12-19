// Practice's random lines: whole lines of the repertoire from the first move, one after another,
// until your first mistake. Unscored, like its random positions.

import { Button } from '@mantine/core'
import type { Move } from 'chess.js'
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useState } from 'react'
import { TrainingBoard } from '../board/TrainingBoard'
import { preparedReplies, uciOf, type PNode, type RNode } from '../repertoire'
import { BoardPanel, EvalFrame } from '../ui/Evaluation'
import { moveText, plural, sideName } from '../ui/format'
import { LineRow, useLookBack } from '../ui/LineNav'
import { answerArrows } from '../ui/moveArrows'
import { NextButton, useWaiting } from '../ui/NextButton'
import { MoveEntry } from './Continuation'
import { showBoard } from './ExploreLines'
import { buildLines, movesIn, type PracticeLine } from './lines'
import { questionNotes } from './notes'
import { nextDelay, playbackDelay, playbackSpeed } from './playback'
import { NothingToPractice, scopeText, type PracticeQuizProps } from './PracticeQuiz'
import { lineReply, shuffled } from './quiz'
import { useReduceHere } from './ReduceHere'
import { playFor } from './sound'
import { StudyPage } from './StudyParts'
import { PgnNotes } from './Trainer'
import { useAutoAdvance } from './useAutoAdvance'
import './gameQuiz.css'

export function RandomLines(props: PracticeQuizProps) {
  const { color, doc, settings, saveFailed, random = Math.random, ways, onSettings, onExit } = props
  const { chapters, maxMove } = settings
  const lines = useMemo(() => buildLines(doc.rep, { color, maxMove, chapters }), [doc.rep, color, maxMove, chapters])
  const start = (id: number) => ({ id, lines, order: shuffled(lines, random), index: 0, passed: 0, over: false })
  const [run, setRun] = useState(() => start(0))
  // Reducing a position changes the lines.
  if (run.lines !== lines) setRun(start(run.id + 1))
  const [typing, setTyping] = useState(false)
  const line = run.order.at(run.index)
  useLayoutEffect(showBoard, [run.id, run.index])

  const cards = lines.length > 0 && (
    <section className="card drill-stats" aria-label="Random lines">
      <h2>Line {run.index + 1} of {run.order.length}</h2>
      <div className="session-tally">
        <span><strong>{run.passed}</strong> In a row</span>
        <span><strong>{run.order.length - run.passed}</strong> Left</span>
      </div>
      <p className="muted">{scopeText(settings, doc.rep.titles)}</p>
      <p className="muted small">Your first mistake ends the run. Your Study schedule doesn’t change.</p>
      {saveFailed && <p className="warn">Couldn’t save your settings. Check your browser’s storage settings.</p>}
    </section>
  )
  return (
    <StudyPage doc={doc} settings={settings} onSettings={onSettings} practice ways={ways} onMode={onExit} cards={cards}>
      {line ? (
        <LineRun
          {...props}
          key={`${run.id}/${run.index}`}
          line={line}
          passed={run.passed}
          last={run.index + 1 === run.order.length}
          typing={typing}
          onTyped={setTyping}
          onEnd={(passed) => setRun((r) => ({ ...r, passed: r.passed + (passed ? 1 : 0), over: !passed }))}
          onNext={() => setRun((r) => (r.over || r.index + 1 === r.order.length ? start(r.id + 1) : { ...r, index: r.index + 1 }))}
        />
      ) : <NothingToPractice color={color} settings={settings} onExit={onExit} />}
    </StudyPage>
  )
}

function LineRun({ line, passed, last, typing, color, doc, deck, settings, random, onReduce, onTyped, onEnd, onNext }: PracticeQuizProps & {
  line: PracticeLine
  /** Lines played without a mistake, this one included once it is. */
  passed: number
  last: boolean
  typing: boolean
  onTyped(typed: boolean): void
  onEnd(passed: boolean): void
  onNext(): void
}) {
  const asked = useMemo(() => new Set(deck.map((item) => item.position)), [deck])
  const replyTo = (position: PNode, path: RNode[]) => lineReply(position, line, movesIn(settings), (to) =>
    asked.has(to) && !path.some((move) => move.pos === to), random)
  const [{ path, reply, result }, setState] = useState(() => ({
    path: [] as RNode[],
    /** The opponent's move, about to be played. */
    reply: line.start.turn === color ? null : replyTo(line.start, []),
    /** The line was played to its end, or a move was missed: the one played, or none when you asked for it. */
    result: null as 'passed' | { played: Move | null } | null,
  }))
  const position = path.at(-1)?.pos ?? line.start
  const missed = result !== null && result !== 'passed' ? result : null
  const answers = preparedReplies(position)
  const answer = answers.find((move) => line.moves.includes(move)) ?? answers.find((move) => deck.some((item) => item.move === move)) ?? answers[0]
  const notation = (moves: RNode[]) => moves.map((move) => moveText(move)).join(' or ')

  const playReply = useEffectEvent(() => {
    playFor(settings, reply!.san)
    setState({ path: [...path, reply!], reply: null, result })
  })
  useEffect(() => {
    if (!reply) return
    const t = setTimeout(playReply, playbackDelay(1, 1, playbackSpeed(settings.playbackSpeed)))
    return () => clearTimeout(t)
  }, [reply, settings.playbackSpeed])

  function play(played: Move, typed: boolean) {
    if (reply || result) return
    onTyped(typed)
    const move = answers.find((move) => uciOf(move) === played.lan)
    playFor(settings, played.san, !move)
    if (!move) return miss(played)
    const next = [...path, move]
    const answered = replyTo(move.pos, next)
    setState({ path: next, reply: answered, result: answered ? null : 'passed' })
    if (!answered) onEnd(true)
  }
  function miss(played: Move | null) {
    setState({ path, reply: null, result: { played } })
    onEnd(false)
  }

  const reduce = useReduceHere({ area: 'quiz', slot: doc.slot, position, previous: path.at(-1), onSave: onReduce })
  const boardFen = reduce.board?.fen ?? position.fen
  const lookBack = useLookBack({ start: line.start.fen, moves: path }, boardFen)
  const { view } = lookBack
  useWaiting(!result)
  const fen = view?.board.fen ?? boardFen
  useAutoAdvance(result === 'passed' && !last && settings.autoNext === true && !view ? nextDelay(settings.advanceDelay, true) : null, onNext)
  const item = missed ? deck.find(({ move }) => move === answer) : undefined
  const notes = item ? questionNotes(item, settings.chapters) : []
  const inARow = `${plural(passed, 'line')} in a row.`

  return (
    <>
      <section className="drill-board" aria-label="Position">
        <EvalFrame area="quiz" fen={fen} orientation={color}>
          <TrainingBoard
            color={color}
            fen={boardFen}
            last={path.at(-1)}
            mark={result === 'passed' ? { sq: path.at(-1)!.to, tone: 'right' } : undefined}
            arrows={missed ? answerArrows(answer) : undefined}
            enabled={!reply && !result}
            settings={settings}
            onPlay={(move) => play(move, false)}
            {...reduce.board}
            {...view && { ...view.board, arrows: undefined }}
          />
        </EvalFrame>
        <LineRow nav={lookBack.nav}>{lookBack.path}</LineRow>
      </section>
      <BoardPanel area="quiz" fen={fen}>
        {reduce.card ?? <section className="card drill-task" aria-labelledby="quiz-heading">
          <div className="quiz-feedback" role="status">
            {!result ? (
              <>
                <h2 id="quiz-heading">{sideName(color)} to move</h2>
                <p className="muted">Play your repertoire move.</p>
              </>
            ) : !missed ? (
              <>
                <h2 id="quiz-heading" className="quiz-correct">{last ? 'Every line played without a mistake' : 'Line complete'}</h2>
                <p>{inARow}</p>
              </>
            ) : (
              <>
                <h2 id="quiz-heading" className="quiz-wrong">
                  {missed.played ? `Incorrect · ${moveText({ ...missed.played, moveNo: answer.moveNo })}` : `Answer · ${notation(answers)}`}
                </h2>
                {missed.played && <p>{notation(answers)} is in your repertoire here.</p>}
                <p className="muted">{inARow}</p>
              </>
            )}
          </div>
          {notes.length > 0 && <PgnNotes notes={notes} />}
          {!result && (
            <MoveEntry key={path.length} fen={position.fen} busy={!!reply} autoFocus={typing} onPlay={(move) => play(move, true)} />
          )}
          <div className="row-actions">
            {!result ? <Button disabled={!!reply} onClick={() => miss(null)}>Show answer</Button> : (
              <NextButton variant="filled" autoFocus={typing} onClick={onNext}>
                {missed || last ? 'Start again →' : 'Next line →'}
              </NextButton>
            )}
            {missed && answers.length > 1 && reduce.button}
          </div>
        </section>}
      </BoardPanel>
    </>
  )
}
