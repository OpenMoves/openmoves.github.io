import { Button, TextInput } from '@mantine/core'
import { Chess, type Move } from 'chess.js'
import { useEffect, useState, type ReactNode } from 'react'
import { TrainingBoard } from '../board/TrainingBoard'
import type { Color } from '../pgn/types'
import { moveComments, preparedReplies, uciOf, type RNode } from '../repertoire'
import type { PracticeSettings } from '../storage/slots'
import { BoardEngine, EvalFrame } from '../ui/Evaluation'
import { lineText, moveText, sideName } from '../ui/format'
import { earlier, LineNav, LineRow, lineSteps, MovePath, usePeek, type LineTo } from '../ui/LineNav'
import { playFor, unlockFor } from './sound'

export type KeyboardEntry = { open: boolean; setOpen(open: boolean): void }

interface Props {
  entry?: KeyboardEntry
  start: RNode
  /** The moves before `start`. */
  line: LineTo
  moveNo: number
  color: Color
  settings: PracticeSettings
  practicing: boolean
  /** Where wide layouts show the analysis: the top of the list right of the board. */
  engineSlot?: HTMLElement | null
  keyboard: boolean
  toolbar: ReactNode
  feedback: ReactNode
  onReplay(): void
  onPractice(): void
}

/** Follow the repertoire graph one move at a time. Transposed branches can
 * come from other chapters, so carry forward the game's move number. */
export function Continuation({
  start, line: before, moveNo, color, settings, practicing, engineSlot, keyboard, entry, toolbar, feedback, onReplay, onPractice,
}: Props) {
  const [moves, setMoves] = useState([start])
  /** How many of them are on the board. Below 1, it shows a position before them. */
  const [ply, setPly] = useState(1)
  const [typing, setTyping] = useState(keyboard)
  const [shown, setShown] = useState(false)
  const [attempt, setAttempt] = useState<Move | null>(null)
  const [outside, setOutside] = useState('')
  const path = moves.slice(0, Math.max(ply, 1))
  const current = path[path.length - 1]
  const options = preparedReplies(current.pos)
  const notes = path.length > 1 ? moveComments(current) : []
  const hidden = practicing && current.turn === color && !shown
  const number = (i: number) => moveNo + Math.floor((i + (color === 'b' ? 1 : 0)) / 2)
  const notation = (move: RNode, i: number) => ({ san: move.san, color: move.color, moveNo: number(i) })
  const line = lineText(path.map(notation))
  /** The whole line, and how much of it is on the board. */
  const steps = [...before.moves, ...moves.map((move, i) => ({ ...notation(move, i), from: move.from, to: move.to, fen: move.fen }))]
  const at = before.moves.length + ply
  const [peeked, peek] = usePeek(steps)
  const onBoard = peeked ?? at
  const view = ply < 1 || onBoard !== at ? earlier({ start: before.start, moves: steps }, onBoard) : null
  const fen = view?.board.fen ?? attempt?.after ?? current.fen
  const area = practicing ? 'drill' : 'analysis'

  useEffect(() => {
    if (!attempt) return
    const timeout = setTimeout(() => setAttempt(null), 550)
    return () => clearTimeout(timeout)
  }, [attempt])

  function go(next: number, typed = false) {
    peek(null)
    setTyping(typed)
    setPly(next)
    setShown(false)
    setOutside('')
    setAttempt(null)
  }

  const to = (place: number) => go(place - before.moves.length)

  function choose(move: RNode, typed = false) {
    unlockFor(settings)
    playFor(settings, move.san)
    if (moves[path.length] !== move) setMoves([...path, move])
    go(path.length + 1, typed)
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
        <EvalFrame area={area} fen={fen} orientation={color}>
          <div role="group" aria-label={view?.label ?? line + ' · ' + sideName(current.turn) + ' to move'}>
            <TrainingBoard
              fen={fen}
              last={attempt ?? current}
              color={color}
              playBoth
              enabled={!attempt && !!options.length}
              settings={settings}
              onPlay={(move) => play(move)}
              {...view?.board}
            />
          </div>
        </EvalFrame>
        <LineRow nav={<LineNav {...lineSteps(at, steps.length, to)} />}><MovePath steps={steps} current={onBoard} onGo={to} onPeek={peek} /></LineRow>
        <BoardEngine area={area} fen={fen} slot={engineSlot} />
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
                    const replies = practicing ? [] : preparedReplies(move.pos)
                    return (
                      <div className="continuation-branch" key={move.id}>
                        <Button onClick={() => choose(move)}>
                          {moveText(notation(move, path.length))}
                        </Button>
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
                entry={entry}
                fen={current.fen}
                busy={!!attempt}
                autoFocus={typing}
                onPlay={(move) => play(move, true)}
              />
            </>
          )}
        </div>
        <div className="continuation-actions">
          <Button onClick={onReplay}>Play again</Button>
          {!practicing && <Button onClick={onPractice}>Practice this position</Button>}
        </div>
      </section>
    </>
  )
}

/**
 * A field for a typed move. With `entry` it is behind a "Type a move" button, which is out of
 * sight until the keyboard reaches it, so pointer and touch players see only the board.
 */
export function MoveEntry({ fen, busy, autoFocus, entry, onPlay }: {
  entry?: KeyboardEntry
  fen: string
  busy: boolean
  autoFocus?: boolean
  onPlay(move: Move): void
}) {
  const [invalid, setInvalid] = useState(false)
  const [opened, setOpened] = useState(false)
  const form = (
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
      <TextInput autoFocus={autoFocus || opened} aria-label="Your move" placeholder="Type a move" autoComplete="off" autoCapitalize="off" spellCheck={false}
        required readOnly={busy} onInput={() => setInvalid(false)} aria-invalid={invalid} />
      <Button type="submit" disabled={busy}>Play</Button>
      {invalid && <span role="alert" className="error">Enter a legal move in chess notation.</span>}
    </form>
  )
  return !entry || entry.open ? form : (
    <button type="button" className="link move-keyboard-reveal" onClick={() => {
      setOpened(true)
      entry.setOpen(true)
    }}>
      Type a move
    </button>
  )
}
