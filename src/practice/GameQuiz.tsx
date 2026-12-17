import type { Move } from 'chess.js'
import { useState } from 'react'
import { TrainingBoard } from '../board/TrainingBoard'
import type { Color } from '../pgn/types'
import { uciOf, type RNode } from '../repertoire'
import type { PracticeSettings } from '../storage/slots'
import { EngineArea, EvalFrame } from '../ui/Evaluation'
import { sideName } from '../ui/format'
import { MoveEntry, type KeyboardEntry } from './Continuation'
import { playMove, unlockAudio } from './sound'
import { useAutoAdvance } from './useAutoAdvance'
import './gameQuiz.css'

export function GameMode({ quiz, disabled, onChange }: {
  quiz?: boolean
  disabled?: boolean
  onChange?(quiz: boolean): void
}) {
  return (
    <div role="group" aria-label="Result mode" className="game-mode">
      {['Learn', 'Quiz'].map((label) => {
        const isQuiz = label === 'Quiz'
        return (
          <label key={label}>
            <input
              type="radio"
              name="game-mode"
              value={label}
              disabled={disabled}
              defaultChecked={onChange ? undefined : !isQuiz}
              checked={onChange ? !!quiz === isQuiz : undefined}
              onChange={() => onChange?.(isQuiz)}
            />
            {label}
          </label>
        )
      })}
    </div>
  )
}

interface Props {
  fen: string
  color: Color
  prepared: RNode[]
  settings: PracticeSettings
  loading: boolean
  last: boolean
  onNext(): void
  onRestart?: () => void
  onTyped(): void
  /** Typing moves, once a keyboard player opens it. It stays open for the next position. */
  entry?: KeyboardEntry
}

// Only the position and legal repertoire replies enter a question. No game
// score, comments, trainer hints or scheduling callbacks are mounted here.
export function QuizTurn({ fen, color, prepared, settings, loading, last, onNext, onRestart, onTyped, entry }: Props) {
  const [answer, setAnswer] = useState<{ move: Move; correct: boolean } | null>(null)
  const [typing, setTyping] = useState(false)
  useAutoAdvance(answer?.correct && !last ? 3000 : null, onNext)

  function play(move: Move) {
    if (answer) return
    const correct = prepared.some((reply) => uciOf(reply) === move.lan)
    setAnswer({ move, correct })
    if (settings.sound !== false) {
      unlockAudio(settings.soundSet)
      void playMove(move.san, settings.soundSet, !correct, settings.volume)
    }
  }

  const shown = answer?.move.after ?? fen
  return (
    <>
      <div className="position-diagram">
        <EvalFrame area="drill" fen={shown} orientation={color}>
          <div className="analysis-board" role="group" aria-label={sideName(color) + ' to move'}>
            <TrainingBoard
              color={color}
              fen={shown}
              enabled={!answer}
              last={answer?.move}
              mark={answer ? { sq: answer.move.to, tone: answer.correct ? 'right' : 'wrong' } : undefined}
              coordinates={settings.coordinates}
              showLegalMoves={settings.showLegalMoves}
              highlightLastMove={settings.highlightLastMove}
              onPlay={play}
            />
          </div>
        </EvalFrame>
      </div>
      <section className="card study-panel departure-info">
        <EngineArea area="drill" fen={shown} place="top" />
        <div className="game-summary">
          <span className="badge reason-new">Unscored</span>
          {loading && <span className="live-label small">In progress</span>}
        </div>
        <div role="status">
          {!onRestart && <p>No positions are currently flagged.</p>}
          {!answer ? (
            <h2>{sideName(color)} to move</h2>
          ) : answer.correct ? (
            <>
              <h2 className="quiz-correct">Correct · {answer.move.san}</h2>
              <p>{!last ? 'Next position in 3 seconds.' : loading ? 'Waiting for more positions…' : 'Last position.'}</p>
            </>
          ) : (
            <>
              <h2 className="quiz-wrong">Incorrect · {answer.move.san}</h2>
              <p>In your repertoire · <strong>{prepared.map((move) => move.san).join(' or ')}</strong></p>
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
              onTyped()
              setTyping(true)
              play(move)
            }}
          />
        ) : !answer.correct ? (
          <button autoFocus={typing} className="btn primary" onClick={() => setAnswer(null)}>Try again</button>
        ) : last && !loading && onRestart && (
          <button autoFocus={typing} className="btn" onClick={onRestart}>Restart quiz</button>
        )}
      </section>
    </>
  )
}
