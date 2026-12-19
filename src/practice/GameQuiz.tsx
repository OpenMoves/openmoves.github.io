import { Button } from '@mantine/core'
import type { Move } from 'chess.js'
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react'
import { TrainingBoard } from '../board/TrainingBoard'
import type { Color } from '../pgn/types'
import type { PracticeSettings } from '../storage/slots'
import { BoardPanel, EvalFrame } from '../ui/Evaluation'
import { sideName } from '../ui/format'
import { useLookBack, type LineTo } from '../ui/LineNav'
import { MoveEntry, type KeyboardEntry } from './Continuation'
import { playFor, unlockFor } from './sound'
import { useAutoAdvance } from './useAutoAdvance'
import './gameQuiz.css'

/** Your answer: right, wrong, still being checked, or impossible to check, with a `note`: after a
 * wrong answer, what was expected; for one that can't be checked, why. */
export interface QuizVerdict {
  status: 'right' | 'wrong' | 'pending' | 'unknown'
  note?: ReactNode
}

interface Props {
  fen: string
  /** The moves before it. */
  line: LineTo
  color: Color
  /** My deviations: your repertoire's moves are right. Opponent deviations: Stockfish judges. */
  judge(move: Move): QuizVerdict
  /** The move that waits for its verdict, or null. */
  onPending?(uci: string | null): void
  /** Compared with your repertoire, not scored by Stockfish. */
  unscored?: boolean
  settings: PracticeSettings
  loading: boolean
  last: boolean
  onNext(): void
  onRestart?: () => void
  onTyped?(): void
  /** Typing moves, once a keyboard player opens it. It stays open for the next position. */
  entry?: KeyboardEntry
}

// Only the position and the verdict on your move enter a question. No game
// score, comments, trainer hints or scheduling callbacks are mounted here.
export function QuizTurn({ fen, line, color, judge, onPending, unscored, settings, loading, last, onNext, onRestart, onTyped, entry }: Props) {
  const [answer, setAnswer] = useState<Move | null>(null)
  const [typing, setTyping] = useState(false)
  const verdict = answer && judge(answer)
  const status = verdict?.status
  const { view, nav } = useLookBack(line, answer?.after ?? fen)
  useAutoAdvance(status === 'right' && !last && !view ? 3000 : null, onNext)
  const pending = answer && status === 'pending' ? answer.lan : null
  const report = useEffectEvent((uci: string | null) => onPending?.(uci))
  useEffect(() => {
    report(pending)
  }, [pending])

  function play(move: Move) {
    if (answer) return
    setAnswer(move)
    unlockFor(settings)
    playFor(settings, move.san, judge(move).status === 'wrong')
  }

  const shown = view?.board.fen ?? answer?.after ?? fen
  return (
    <>
      <div className="position-diagram">
        <EvalFrame area="drill" fen={shown} orientation={color}>
          <div role="group" aria-label={view?.label ?? sideName(color) + ' to move'}>
            <TrainingBoard
              color={color}
              fen={shown}
              enabled={!answer}
              last={answer ?? undefined}
              mark={answer && (status === 'right' || status === 'wrong')
                ? { sq: answer.to, tone: status } : undefined}
              settings={settings}
              onPlay={play}
              {...view?.board}
            />
          </div>
        </EvalFrame>
        <div className="line-row muted">
          {view && <span aria-live="polite">{view.label}</span>}
          {nav}
        </div>
      </div>
      <BoardPanel area="drill" fen={shown}>
        <section className="card drill-task">
          {(unscored || loading) && (
            <div className="drill-context">
              {unscored && <span className="badge reason-new">Unscored</span>}
              {loading && <span className="live-label small">In progress</span>}
            </div>
          )}
          <div className="quiz-feedback" role="status">
            {!onRestart && <p>No positions are currently flagged.</p>}
            {!answer ? (
              <h2>{sideName(color)} to move</h2>
            ) : status === 'right' ? (
              <>
                <h2 className="quiz-correct">Correct · {answer.san}</h2>
                {verdict?.note && <p>{verdict.note}</p>}
                <p>{!last ? 'Next position in 3 seconds.' : loading ? 'Waiting for more positions…' : 'Last position.'}</p>
              </>
            ) : status === 'wrong' ? (
              <>
                <h2 className="quiz-wrong">Incorrect · {answer.san}</h2>
                <p>{verdict?.note}</p>
              </>
            ) : status === 'pending' ? (
              <h2>Checking {answer.san}…</h2>
            ) : (
              <>
                <h2>{answer.san}</h2>
                <p>{verdict?.note}</p>
              </>
            )}
          </div>
          {!answer ? (
            <MoveEntry
              fen={fen}
              busy={false}
              autoFocus={typing}
              entry={entry}
              reveal
              onPlay={(move) => {
                onTyped?.()
                setTyping(true)
                play(move)
              }}
            />
          ) : status === 'wrong' || status === 'unknown' ? (
            <Button autoFocus={typing} variant="filled" onClick={() => setAnswer(null)}>Try again</Button>
          ) : status === 'right' && last && !loading && onRestart && (
            <Button autoFocus={typing} onClick={onRestart}>Restart quiz</Button>
          )}
        </section>
      </BoardPanel>
    </>
  )
}
