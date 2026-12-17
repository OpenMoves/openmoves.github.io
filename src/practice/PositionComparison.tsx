import { Chess, type Square } from 'chess.js'
import type { Color } from '../pgn/types'
import { useEvaluationSwitch } from '../engine/evaluation'
import { Board } from '../ui/Board'
import { EvalFrame, EvalReadout, EvalSwitch } from '../ui/Evaluation'
import { NextButton } from '../ui/NextButton'
import { lineText, moveText, sideName } from '../ui/format'
import { changedSquares } from './confusion'
import type { Exercise } from './deck'

const pieces = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }

function differences(item: Exercise, squares: string[]) {
  const board = new Chess(item.position.fen)
  const labels = squares.flatMap((sq) => {
    const piece = board.get(sq as Square)
    return piece ? [`${sideName(piece.color)} ${pieces[piece.type]} on ${sq}`] : []
  })
  return labels.length ? labels.join(', ') : `Empty: ${squares.join(', ')}`
}

interface Props {
  a: Exercise
  b: Exercise
  color: Color
  coordinates?: boolean
  onNext(): void
}

/** Both diagrams show the decision, before the player moves a piece. */
export function PositionComparison({ a, b, color, coordinates, onNext }: Props) {
  const evaluation = useEvaluationSwitch('practice')
  const squares = changedSquares(a, b)
  const examples = [a, b].map((item) => ({
    item,
    response: moveText(item.move),
    path: lineText(item.line.moves.slice(0, item.ply)) || 'Starting position',
    difference: differences(item, squares),
  }))
  return (
    <>
      <section className="drill-board comparison-boards" aria-label="Positions before your moves">
        {examples.map(({ item, response, path, difference }) => (
          <figure key={item.key}>
            <EvalFrame area="practice" fen={item.position.fen} orientation={color}>
              <Board
                fen={item.position.fen}
                orientation={color}
                coordinates={coordinates}
                highlights={squares}
                arrows={[{ key: 'answer', from: item.move.from, to: item.move.to, tone: 'keep', focus: true }]}
                label={`${difference}. Play ${response}.`}
              />
            </EvalFrame>
            {evaluation && (
              <div className="eval-line">
                <EvalReadout fen={item.position.fen} />
              </div>
            )}
            <figcaption>
              <span>{path}</span> <strong>{response}</strong>
            </figcaption>
          </figure>
        ))}
        <div className="eval-line">
          <EvalSwitch area="practice" on={evaluation} />
        </div>
      </section>
      <section className="card drill-task comparison-task" aria-live="polite">
        <h1>Compare positions</h1>
        <dl>
          {examples.map(({ item, response, difference }) => (
            <div key={item.key}>
              <dt>{difference}</dt>
              <dd>{response}</dd>
            </div>
          ))}
        </dl>
        <NextButton className="btn primary" onClick={onNext}>
          Next →
        </NextButton>
      </section>
    </>
  )
}
