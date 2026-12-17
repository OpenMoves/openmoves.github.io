import { Chess, type Move } from 'chess.js'
import { useEffect, useState, type ReactNode } from 'react'
import { TrainingBoard } from '../board/TrainingBoard'
import type { Color } from '../pgn/types'
import { moveComments, uciOf, type RNode } from '../repertoire'
import type { PracticeSettings } from '../storage/slots'
import { lineText, moveText, sideName } from '../ui/format'
import { playMove, unlockAudio } from './sound'

interface Props {
  start: RNode
  moveNo: number
  color: Color
  settings: PracticeSettings
  practicing: boolean
  keyboard: boolean
  toolbar: ReactNode
  feedback: ReactNode
  onReplay(): void
  onPractice(): void
}

/** Follow the repertoire graph one move at a time. Transposed branches can
 * come from other chapters, so carry forward the game's move number. */
export function Continuation({
  start, moveNo, color, settings, practicing, keyboard, toolbar, feedback, onReplay, onPractice,
}: Props) {
  const [path, setPath] = useState([start])
  const [typing, setTyping] = useState(keyboard)
  const [shown, setShown] = useState(false)
  const [attempt, setAttempt] = useState<Move | null>(null)
  const [outside, setOutside] = useState('')
  const current = path[path.length - 1]
  const options = current.pos.moves.filter((m) => m.enabled && m.from)
  const notes = path.length > 1 ? moveComments(current) : []
  const hidden = practicing && current.turn === color && !shown
  const number = (i: number) => moveNo + Math.floor((i + (color === 'b' ? 1 : 0)) / 2)
  const notation = (move: RNode, i: number) => ({ san: move.san, color: move.color, moveNo: number(i) })
  const line = lineText(path.map(notation))

  useEffect(() => {
    if (!attempt) return
    const timeout = setTimeout(() => setAttempt(null), 550)
    return () => clearTimeout(timeout)
  }, [attempt])

  function go(next: RNode[], typed = false) {
    setTyping(typed)
    setPath(next)
    setShown(false)
    setOutside('')
    setAttempt(null)
  }

  function choose(move: RNode, typed = false) {
    if (settings.sound !== false) {
      unlockAudio(settings.soundSet)
      void playMove(move.san, settings.soundSet, false, settings.volume)
    }
    go([...path, move], typed)
  }

  function play(move: Move, typed = false) {
    if (attempt) return
    const match = options.find((m) => uciOf(m) === move.lan)
    if (match) choose(match, typed)
    else {
      setOutside(move.san)
      setAttempt(move)
    }
  }

  return (
    <>
      <div className="position-diagram">
        <div role="group" className="analysis-board" aria-label={line + ' · ' + sideName(current.turn) + ' to move'}>
          <TrainingBoard
            fen={attempt?.after ?? current.fen}
            last={attempt ?? current}
            color={color}
            playBoth
            enabled={!attempt && !!options.length}
            coordinates={settings.coordinates}
            showLegalMoves={settings.showLegalMoves}
            highlightLastMove={settings.highlightLastMove}
            onPlay={(move) => play(move)}
          />
        </div>
        <div className="drill-path">
          <span>{line}</span>
          {path.length > 1 && (
            <button className="link" onClick={() => go(path.slice(0, -1))}>← Back one move</button>
          )}
        </div>
      </div>
      <section className="card study-panel departure-info">
        {toolbar}
        <div className="analysis-feedback" aria-live="polite">
          {path.length === 1 ? feedback : <h2>In prep · {moveText(notation(current, path.length - 1))}</h2>}
          {!!notes.length && <div className="context" role="group" aria-label="PGN comments" tabIndex={0}>{notes.join(' ')}</div>}
          {outside && <p>{outside} is outside this line. Try another move.</p>}
        </div>
        <div className="continuation">
          {!options.length ? <p role="status">End of saved line.</p> : (
            <>
              <h3>{sideName(current.turn)} to move</h3>
              {hidden ? (
                <button className="link" onClick={() => setShown(true)}>Show repertoire moves</button>
              ) : (
                <div className="continuation-moves" role="group" aria-label="Repertoire continuations">
                  {options.map((move) => {
                    const replies = practicing ? [] : move.pos.moves.filter((reply) => reply.enabled && reply.from)
                    return (
                      <div className="continuation-branch" key={move.id}>
                        <button className="btn" onClick={() => choose(move)}>
                          {moveText(notation(move, path.length))}
                        </button>
                        {!!replies.length && (
                          <span className="muted small">
                            → {replies.map((reply) => moveText(notation(reply, path.length + 1))).join(' · ')}
                          </span>
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
              <MoveEntry
                key={path.length}
                fen={current.fen}
                busy={!!attempt}
                autoFocus={typing}
                onPlay={(move) => play(move, true)}
              />
            </>
          )}
        </div>
        <button className="btn" onClick={onReplay}>Play again</button>
        {!practicing && <button className="btn" onClick={onPractice}>Practice this position</button>}
      </section>
    </>
  )
}

export function MoveEntry({ fen, busy, autoFocus, onPlay }: {
  fen: string
  busy: boolean
  autoFocus?: boolean
  onPlay(move: Move): void
}) {
  const [invalid, setInvalid] = useState(false)
  return (
    <form
      className="analysis-move"
      onSubmit={(event) => {
        event.preventDefault()
        if (busy) return
        const input = event.currentTarget.querySelector('input')!
        let move: Move
        try {
          const text = input.value.trim()
          if (text === '--') throw new Error()
          move = new Chess(fen).move(text)
        } catch {
          setInvalid(true)
          input.focus()
          return
        }
        setInvalid(false)
        input.value = ''
        onPlay(move)
      }}
    >
      <input autoFocus={autoFocus} aria-label="Your move" placeholder="Type a move" autoComplete="off" autoCapitalize="off" spellCheck={false}
        required readOnly={busy} onInput={() => setInvalid(false)} aria-invalid={invalid} />
      <button className="btn" disabled={busy}>Play</button>
      {invalid && <span role="alert" className="error">Enter a legal move in chess notation.</span>}
    </form>
  )
}
