import type { DrawShape } from '@lichess-org/chessground/draw'
import { Button } from '@mantine/core'
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactElement, type ReactNode } from 'react'
import type { Move } from 'chess.js'
import { arrow, TrainingBoard, type BoardProps } from '../board/TrainingBoard'
import type { PracticeDoc, StudyPosition } from '../pages/actions'
import type { Color } from '../pgn/types'
import { preparedReplies, uciOf, type Repertoire, type RNode } from '../repertoire'
import type { Slot } from '../storage/keys'
import { store, type PracticeSettings } from '../storage/slots'
import { BoardPanel, EvalFrame } from '../ui/Evaluation'
import { moveText, sideName, timeAgo } from '../ui/format'
import { Dialog } from '../ui/Dialog'
import { answerArrows } from '../ui/moveArrows'
import { ProgressBar } from '../ui/ProgressBar'
import { NextButton, usePageKeys } from '../ui/NextButton'
import { useAutoAdvance } from './useAutoAdvance'
import { moreReview, nextInSession, positionReplies, reviewFinished, sessionProgress, stillToAsk, type Session } from './session'
import type { Exercise } from './deck'
import { comparisonKind, findConfusion } from './confusion'
import { MovePath, MovesCard, useExplore } from './ExploreLines'
import { isPaired, keepReviewPick, withinComparisonLimit } from './pairedReview'
import { PositionComparison } from './PositionComparison'
import { useReduceHere } from './ReduceHere'
import { StudyPage } from './StudyParts'
import { positionBefore } from './lines'
import { questionNotes } from './notes'
import {
  deviationPlies,
  nextDelay,
  planTurns,
  playbackDelay,
  playbackSpeed,
  revealAfterMiss,
  reviewStart,
} from './playback'
import { playFor } from './sound'
import { fromGames, moveStatus, type Attempt, type Outcome, type Progress } from './srs'

interface Props {
  color: Color
  doc: PracticeDoc
  deck: Exercise[]
  settings: PracticeSettings
  progress: Progress
  session: Session
  onSettings(settings: PracticeSettings): void
  onAnswer(key: string, outcome: Outcome, confusedWith?: string): void
  onSave(): Promise<boolean>
  /** Saves the moves kept at one position, then passes the new `doc` and `deck`. */
  onReduce(at: StudyPosition): Promise<void>
  onExit(notice?: string): void
  onPractice(): void
  /** The left column's cards. */
  children: ReactNode
}

export function Trainer({
  color,
  doc,
  deck,
  progress,
  settings,
  session: initialSession,
  onSettings,
  onAnswer,
  onSave,
  onReduce,
  onExit,
  onPractice,
  children,
}: Props) {
  const [leaving, setLeaving] = useState<{ href: string; saved: Promise<boolean> } | null>(null)
  const leave = (href: string) => setLeaving({ href, saved: onSave() })
  function follow(event: MouseEvent<HTMLAnchorElement>) {
    // Preserve native open-in-new-tab/window behavior.
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    leave(event.currentTarget.hash)
  }

  // Changing filters during Learn can open up more new moves. Keep the
  // original progress snapshot so due cards never enter and retries stay eligible.
  const [before] = useState(progress)
  // A review that runs out goes on with the moves due now that it hasn't asked yet.
  const [items, setItems] = useState(initialSession.items)
  const session = useMemo(() => ({
    ...initialSession,
    items: initialSession.mode === 'learn' ? deck.filter(({ key }) => !before[key] && !fromGames(progress[key])) : items,
  }), [initialSession, deck, progress, before, items])

  const [seenReplies] = useState(() => new Map<string, string>())
  const [round, setRound] = useState(() => ({
    id: 0,
    pick: nextInSession(session, deck, progress, [], null, settings, Date.now()),
    /** The question just answered. */
    solved: null as Exercise | null,
  }))
  const { item, compareWith } = round.pick
  const partner = compareWith ?? round.pick.pending?.second
  const paired = useMemo(
    () =>
      !!(
        item &&
        partner &&
        settings.comparePositions !== false &&
        isPaired(round.pick) &&
        withinComparisonLimit(item, partner, settings.compareSquares, settings.compareMoveOrders)
      ),
    [item, partner, round.pick, settings.comparePositions, settings.compareSquares, settings.compareMoveOrders],
  )
  const [history, setHistory] = useState<Attempt[]>([])
  const { remaining, completed } = useMemo(() => sessionProgress(session, history), [session, history])
  const later = useMemo(() => stillToAsk(deck, progress, Date.now(), remaining), [deck, progress, remaining])

  const advance = (solved: Exercise | null = null) => {
    const now = Date.now()
    let pick = nextInSession(session, deck, progress, history, round.pick, settings, now)
    if (!pick.item && session.mode === 'review') {
      // No stop between rounds. Moves asked in this review, including misses, wait for the next one.
      const batch = moreReview(deck, progress, now, new Set(history.map((a) => a.item.key)))
      if (batch.length) {
        const items = [...session.items, ...batch]
        setItems(items)
        pick = nextInSession({ ...session, items }, deck, progress, history, round.pick, settings, now)
      }
    }
    setRound({ id: round.id + 1, pick, solved })
  }

  // Narrowing depth or chapters can remove the current question, and so can finding the move in
  // your games. That happens only before it is answered. Reducing a position starts it over.
  const known = session.mode === 'learn' && !!item && fromGames(progress[item.key])
  const adjust = useEffectEvent(() => {
    if (!item || (deck.includes(item) && !known && !round.pick.pending && !compareWith)) return
    const pick = !known && keepReviewPick(deck, round.pick)
    if (pick) setRound({ ...round, pick })
    else advance((!known && deck.find((p) => p.key === item.key)) || null)
  })
  useEffect(() => {
    adjust()
  }, [deck, known])

  // Nothing left to ask: back to the repertoire's page, with what happened. The final answer
  // and any comparison stay visible until the usual Next. Learning is never started from here.
  const finished = useEffectEvent(() => reviewFinished(session, history, deck, progress, Date.now()))
  useLayoutEffect(() => {
    if (item || leaving) return
    if (session.mode === 'review') onExit(finished())
    else if (session.mode === 'learn') onExit('No more new moves in this selection.')
    else if (completed < session.items.length) onExit('No more moves in this drill for the current selection.')
    else onExit('Extra review finished.')
  }, [item, session, completed, leaving, onExit])

  const miss = (key: string, playedUci?: string) => {
    const target = key === item?.key ? item : deck.find((p) => p.key === key)
    // Detect move orders for inline feedback even if the player skips those pairs.
    const other =
      playedUci && target && !paired && settings.comparePositions !== false
        ? findConfusion(deck, progress, target, playedUci, settings.compareSquares, true)
        : null
    const moveOrder = !!(target && other && comparisonKind(target, other) === 'order')
    onAnswer(key, 'wrong', moveOrder && !settings.compareMoveOrders ? undefined : other?.key)
    return moveOrder
  }

  const finish = (item: Exercise, outcome: Outcome) => {
    // Misses are recorded immediately on the first error or hint.
    if (outcome !== 'wrong') onAnswer(item.key, outcome)
    setHistory((recent) => [{ item, outcome }, ...recent])
  }

  return (
    <StudyPage doc={doc} settings={settings} onSettings={onSettings} onNavigate={follow} onMode={onPractice} cards={children}>
      {leaving && (
        <LeaveSession
          {...leaving}
          active={!!item}
          onStay={() => setLeaving(null)}
          onRetry={() => leave(leaving.href)}
        />
      )}
      {item && (
        <Question
          key={round.id}
          paused={!!leaving}
          item={item}
          retry={session.mode === 'learn' && history.some((a) => a.item.key === item.key)}
          solved={round.solved}
          seenReplies={seenReplies}
          paired={paired}
          compareWith={paired ? compareWith : undefined}
          color={color}
          rep={doc.rep}
          slot={doc.slot}
          onReduce={onReduce}
          later={later}
          settings={settings}
          progress={progress}
          onMiss={miss}
          onFinish={(outcome) => finish(item, outcome)}
          onNext={() => advance(item)}
        />
      )}
    </StudyPage>
  )
}

/** The PGN's comments at a position, each with its chapter. */
export function PgnNotes({ notes }: { notes: { label: string; text: string }[] }) {
  return (
    <div className="context" role="group" aria-label="PGN comments" tabIndex={0}>
      {notes.map(({ label, text }) => (
        <p key={label}>
          <strong>{label}</strong> {text}
        </p>
      ))}
    </div>
  )
}

function LeaveSession({ active, href, saved, onStay, onRetry }: {
  active: boolean
  href: string
  saved: Promise<boolean>
  onStay(): void
  onRetry(): void
}) {
  const [status, setStatus] = useState<'saving' | 'saved' | 'failed'>('saving')
  useEffect(() => {
    // Escape or Back can dismiss the prompt while a write is pending.
    let current = true
    const origin = location.hash
    void saved.then(ok => {
      if (!current || location.hash !== origin) return
      if (ok && !active) location.hash = href
      else setStatus(ok ? 'saved' : 'failed')
    })
    return () => { current = false }
  }, [active, href, saved])

  return (
    <Dialog question title={active ? 'End this session?' : 'Leave review?'} describedBy="leave-message" onClose={onStay}
      actions={(
        <>
          <Button onClick={onStay}>{active ? 'Keep studying' : 'Stay here'}</Button>
          {status === 'failed' ? (
            <>
              <Button variant="filled" color="red" onClick={() => { location.hash = href }}>Leave without saving</Button>
              <Button variant="filled" onClick={() => { setStatus('saving'); onRetry() }}>Retry</Button>
            </>
          ) : (
            <Button variant="filled" disabled={status === 'saving'} onClick={() => { location.hash = href }}>
              {active ? 'End and leave' : 'Leave'}
            </Button>
          )}
        </>
      )}>
      <p id="leave-message" role="status">
        {status === 'saving' ? 'Saving progress…'
          : status === 'failed' ? 'Couldn’t save progress or settings. Leaving now may lose changes.'
          : store().persistent ? 'Your progress is saved. This session won’t resume.'
          : 'Progress stays in this tab until reload. This session won’t resume.'}
      </p>
    </Dialog>
  )
}

interface AnalysisProps {
  prepared: RNode[]
  color: Color
  settings: PracticeSettings
  previous?: { from: string; to: string }
  practicing: boolean
  loading: boolean
  /** Shown until you play a move. null: the arrows are off. */
  arrows: DrawShape[] | null
  onNext(): void
  children(turn: {
    board: ReactElement<BoardProps>
    /** The position the board shows. */
    fen: string
    /** The line that led here, and Replay. */
    path: ReactNode
    feedback: ReactNode
    busy: boolean
    done: boolean
    continuation?: RNode
    play(move: Move): void
  }): ReactNode
}

// Share the trainer's move handling, hints, replay and note timing. There is
// deliberately no progress or scheduling callback on an analysis board.
export function AnalysisTurn(props: AnalysisProps) {
  const replies = useMemo(() => positionReplies(props.prepared), [props.prepared])
  return (
    <Question
      analysis={props}
      item={replies[0]}
      replies={replies}
      color={props.color}
      settings={props.settings}
      progress={{}}
      onMiss={() => false}
      onFinish={() => {}}
      onNext={props.onNext}
    />
  )
}

interface QuestionProps {
  paused?: boolean
  /** Review's questions, with every prepared reply in `replies`. */
  analysis?: AnalysisProps
  replies?: Exercise[]
  item: Exercise
  retry?: boolean
  /** The question before this one: the replay goes on from there if it can. */
  solved?: Exercise | null
  /** The opponent's reply last seen in each position, from question to question. */
  seenReplies?: Map<string, string>
  paired?: boolean
  compareWith?: Exercise
  color: Color
  /** The repertoire to look around in. Review's questions have none. */
  rep?: Repertoire
  slot?: Slot
  onReduce?: Props['onReduce']
  /** The cards still to be asked, which aren't shown while looking around. */
  later?: ReadonlySet<string>
  settings: PracticeSettings
  progress: Progress
  onMiss(key: string, playedUci?: string): boolean
  onFinish(outcome: Outcome): void
  onNext(): void
}

interface Flash {
  move: Move
  other: boolean
  moveOrder: boolean
}

function Question({
  paused = false,
  analysis,
  replies,
  item: target,
  retry,
  solved = null,
  seenReplies = new Map(),
  paired,
  compareWith,
  color,
  rep,
  slot,
  onReduce,
  later,
  settings,
  progress,
  onMiss,
  onFinish,
  onNext,
}: QuestionProps) {
  const [holdPosition, setHoldPosition] = useState(false)
  const [answer, setAnswer] = useState<Exercise>()
  const item = answer ?? target
  const chapter = rep && rep.titles.length > 1 ? rep.titles[item.chapter] : null
  const { line } = item
  const [status] = useState(() => moveStatus(progress[item.key], Date.now()))
  const [turns] = useState(() =>
    planTurns(item, status === 'new', reviewStart(item, solved, settings.replayScope), rep ? settings : { newMoveStart: 'skip' }))
  const [changes] = useState(() => deviationPlies(item, seenReplies))
  const [index, setIndex] = useState(0)
  const turn = turns[index]
  const { ply, position, move } = answer ?? turn
  const warmingUp = ply < item.ply
  const guided = !analysis && !warmingUp && status === 'new' && settings.showNew
  const [requestedHint, setRequestedHint] = useState(0)
  const hint = guided ? 2 : requestedHint
  const [mistakes, setMistakes] = useState(0)
  const [flash, setFlash] = useState<Flash | null>(null)
  const [feedback, setFeedback] = useState<Flash | null>(null)
  const [done, setDone] = useState<Outcome | null>(null)
  const [comparing, setComparing] = useState(false)
  const viewingComparison = comparing && !!compareWith
  const [playback, setPlayback] = useState(() => turn.playback && { ...turn.playback, start: turn.playback.ply })
  const replay = playback?.ply ?? null
  const start = playback?.start ?? 0
  const replying = playback?.kind === 'reply'
  const speed = playbackSpeed(settings.playbackSpeed)
  const changed = settings.pauseOnChange !== false && replay != null && replay > start && changes.has(replay - 1)
  const path = useRef<HTMLSpanElement>(null)
  const previous = line.moves[ply - 1]
  const missed = mistakes > 0 || requestedHint > 0
  // Turning off guidance after seeing the arrow isn't an unaided recall.
  const shownAnswer = useRef(false)
  useEffect(() => {
    if (guided && !playback && !done) shownAnswer.current = true
  }, [guided, playback, done])
  const busy = !!flash || replay != null || !!done
  // The answer and the comments come together: while a move is being shown, and once it is played.
  const showing = hint === 2 && replay == null && (!analysis || analysis.practicing)
  // Seeing every move here isn't an unaided recall of one of them.
  const reduce = useReduceHere({
    area: 'practice', slot, position, previous, suspended: paused, onOpen: () => { shownAnswer.current = true }, onSave: onReduce,
  })
  const explore = useExplore({
    rep, settings, chapter: item.chapter, start: line.start, steps: line.moves.slice(0, done && !reduce.board ? ply + 1 : ply),
    asked: done ? undefined : { move, shown: showing }, later,
  })
  const { looking } = explore
  const halted = paused || looking || !!reduce.board
  const playStep = useEffectEvent((i: number) => {
    const step = line.moves[i]
    // A shortened or skipped replay mustn't replace a reply the player actually saw.
    const before = positionBefore(line, i)
    if (item.opponentForks.has(before)) {
      const uci = uciOf(step)
      if (uci) seenReplies.set(before.key, uci)
    }
    playFor(settings, step.san)
  })

  useEffect(() => {
    if (halted || !flash) return
    const t = setTimeout(() => setFlash(null), 600)
    return () => clearTimeout(t)
  }, [halted, flash])
  useEffect(() => {
    const el = path.current
    if (el) el.scrollTop = el.scrollHeight
  }, [ply, replay, done])
  useEffect(() => {
    if (halted || !playback) return
    const played = playback.ply
    const t = setTimeout(
      () => {
        if (played === ply) setPlayback(null)
        else {
          playStep(played)
          setPlayback({ ...playback, ply: played + 1 })
        }
      },
      playbackDelay(played, ply, speed, playback.start, changed, settings.pauseMs),
    )
    return () => clearTimeout(t)
  }, [halted, line, ply, playback, speed, changed, settings.pauseMs])

  // Give the player time to study the two positions, even with auto-advance on.
  const proceed = () => {
    if (compareWith && !comparing) setComparing(true)
    else onNext()
  }
  const notes = done || showing ? questionNotes({ ...item, ply, move }, analysis ? null : settings.chapters) : []
  const continuation = analysis && done && preparedReplies(move.pos).length ? move : undefined
  const explanation = notes.map((note) => note.text).join(' ')
  const delay = done && !continuation && !holdPosition && !viewingComparison && settings.autoNext === true
    ? nextDelay(settings.advanceDelay, done === 'right', explanation)
    : null
  useAutoAdvance(paused || explore.moved || reduce.board ? null : delay, proceed)

  const play = (played: Move) => {
    if (paused || busy) return
    const accepted = replies?.find((reply) => uciOf(reply.move) === played.lan)
    const correct = !!accepted || played.lan === uciOf(move)
    const other = !correct && position.moves.some((m) => uciOf(m) === played.lan)
    playFor(settings, played.san, !correct && !other)
    if (correct) {
      explore.reset()
      // Rehearsing a common opening mustn't advance its review date every time.
      if (warmingUp) {
        setIndex(index + 1)
        const reply = turns[index + 1].playback
        setPlayback(reply && { ...reply, start: reply.ply })
        setRequestedHint(0)
        setMistakes(0)
        setFeedback(null)
        return
      }
      const outcome: Outcome = missed ? 'wrong' : guided || shownAnswer.current ? 'learned' : 'right'
      // Finishing a scan must never start an advance timer for a move made mid-stream.
      if (analysis?.loading) setHoldPosition(true)
      if (accepted) setAnswer(accepted)
      setDone(outcome)
      onFinish(outcome)
      return
    }
    const moveOrder = !other && !missed && onMiss(turn.key, guided || shownAnswer.current ? undefined : played.lan)
    const attempt = { move: played, other, moveOrder }
    setFlash(attempt)
    setFeedback(attempt)
    if (other) return
    setMistakes(mistakes + 1)
    if (revealAfterMiss(settings.revealMove, !warmingUp && status === 'new', mistakes + 1)) setRequestedHint(2)
  }

  const giveHint = (level: number) => {
    if (busy || hint >= level) return
    if (!missed) onMiss(turn.key)
    setRequestedHint(level)
    setFeedback(null)
  }
  const canReplay = ply > 0 && !done && !replying
  const toggleReplay = () => {
    if (canReplay && !flash) setPlayback(playback ? null : { kind: 'replay', ply: 0, start: 0 })
  }
  usePageKeys((key, event) => {
    // Until you answer there is no Next for Space to press, and it mustn't scroll the page either.
    if (key === ' ' && !analysis && !done && !(event.target as Element).closest('button')) event.preventDefault()
    if (halted || event.repeat) return
    if (key === 'h' && (!analysis || analysis.practicing)) giveHint(Math.min(2, hint + 1))
    else if (key === 'r') toggleReplay()
  })

  if (viewingComparison)
    return (
      <PositionComparison coordinates={settings.coordinates} a={compareWith} b={item} color={color} onNext={onNext} />
    )

  const prompt = feedback
    ? feedback.other
      ? `${feedback.move.san} is in your repertoire. No penalty.`
      : feedback.moveOrder
        ? hint === 2
          ? `In the other line, ${move.san} comes before ${feedback.move.san}.`
          : `Check the move order before ${feedback.move.san}.`
        : `${feedback.move.san} isn’t in this line.`
    : hint === 1
      ? `Move the piece on ${move.from}.`
      : null
  const mark = flash
    ? { sq: flash.move.to, tone: flash.other ? ('other' as const) : ('wrong' as const) }
    : done
      ? { sq: move.to, tone: 'right' as const }
      : replay == null && hint === 1
        ? { sq: move.from, tone: 'hint' as const }
        : undefined
  const reviewing = analysis && !analysis.practicing
  const prior = reviewing ? analysis.previous : previous
  const last = replay != null ? line.moves[replay - 1] : (flash?.move ?? (done ? move : prior))
  const fen =
    replay != null ? positionBefore(line, replay).fen : (flash?.move.after ?? (done ? move.fen : position.fen))
  let heading = `${sideName(color)} to move`
  if (done && analysis) heading = `In prep · ${moveText(move)}`
  else if (done) heading = done === 'right' ? `Correct · ${moveText(move)}` : moveText(move)
  else if (replying) heading = `${sideName(previous.color)} plays ${previous.san}`
  else if (changed && replay != null) heading = moveText(line.moves[replay - 1])
  else if (replay != null) heading = 'Replay'
  else if (hint === 2 && !reviewing) heading = `Play ${moveText(move)}`
  else if (feedback) heading = feedback.other ? 'Try another move' : 'Try again'
  const reason = warmingUp ? 'recall' : paired ? 'due' : status

  // After the answer any move can be tried, for both sides.
  const free = !!(done && rep)
  const board = (
    <TrainingBoard
      settings={settings}
      key={playback?.kind === 'replay' ? 'replay' : 'play'}
      color={color}
      fen={fen}
      last={last}
      speed={changed ? speed * 0.7 : playback ? speed : 1}
      enabled={!busy || free}
      playBoth={free}
      arrows={analysis?.arrows === null ? null : busy ? undefined : reviewing ? analysis.arrows : hint !== 2 ? undefined : analysis ? [arrow(move, 'green')] : answerArrows(move)}
      mark={mark}
      onPlay={done ? explore.play : play}
      {...reduce.board}
      {...looking && { fen: explore.fen, last: explore.last, speed: 1, enabled: true, playBoth: true, choices: undefined, arrows: undefined, mark: undefined, onPlay: explore.play }}
    />
  )
  const route = (
    <>
      <span ref={path}>
        {analysis && ply > 0 && 'Repertoire line · '}
        {replay == null || looking ? explore.path : <MovePath steps={line.moves.slice(0, replay)} />}
      </span>
      {canReplay && !looking && (
        <button
          className="link"
          title={replay == null ? 'Replay from the start (R)' : 'Skip to your turn (R)'}
          disabled={!!flash}
          onClick={toggleReplay}
        >
          {replay == null ? '↻ Replay' : 'Skip replay'}
        </button>
      )}
    </>
  )
  const nextButton = (
    <NextButton variant="filled" fullWidth onClick={proceed} title={compareWith ? 'Compare positions' : 'Next position'}>
      {compareWith ? 'Compare positions →' : 'Next →'}
    </NextButton>
  )
  // Once the question gives away that there are other moves here.
  const reduceButton = rep && preparedReplies(position).length > 1 && (hint > 0 || feedback?.other) ? reduce.button : null
  const Heading = analysis ? 'h2' : 'h1'
  const response = (
    <>
      <Heading className={done ? 'learned-text' : undefined}>{heading}</Heading>
      {done ? (
        <>
          {done === 'right' && !analysis && <p className="muted">Next review {timeAgo(progress[item.key].due)}.</p>}
          {explanation && <PgnNotes notes={notes} />}
          {reduceButton && <div className="row-actions">{reduceButton}</div>}
          {!analysis && nextButton}
        </>
      ) : replay != null ? (
        !replying && (
          <ProgressBar className="replay-progress" label="Moves replayed" value={replay - start} max={ply - start} />
        )
      ) : (
        <>
          {prompt && <p className={feedback && !feedback.other ? 'error' : 'muted'}>{prompt}</p>}
          {explanation && <PgnNotes notes={notes} />}
          {!reviewing && (hint < 2 || reduceButton) && (
            <div className="row-actions">
              {hint < 2 && (
                <Button disabled={busy} onClick={() => giveHint(hint + 1)} title="Hint (H)">
                  {hint === 0 ? 'Hint' : 'Show move'} <kbd>H</kbd>
                </Button>
              )}
              {hint === 0 && (
                <Button variant="subtle" disabled={busy} onClick={() => giveHint(2)}>
                  Show move
                </Button>
              )}
              {reduceButton}
            </div>
          )}
        </>
      )}
    </>
  )
  if (analysis)
    return analysis.children({ board, fen, path: route, feedback: response, busy, done: !!done, continuation, play })
  const question = (
    <section className="card drill-task" aria-live="polite">
      <div className="drill-context">
        <span className={`badge reason-${reason}`}>
          {{ recall: 'Warm-up', new: 'New', due: retry ? 'Retry' : 'Review', learned: 'Extra review' }[reason]}
        </span>
        {warmingUp && (
          <span>
            Move {move.moveNo} of {item.move.moveNo}
          </span>
        )}
        {done && chapter && <span title={chapter}>{chapter}</span>}
      </div>
      {response}
    </section>
  )
  const boardFen = looking ? explore.fen : reduce.board?.fen ?? fen
  return (
    <>
      <section className="drill-board">
        <EvalFrame area="practice" fen={boardFen} orientation={color}>
          {board}
        </EvalFrame>
        <div className="drill-path">{route}{explore.nav}</div>
      </section>
      <BoardPanel area="practice" fen={boardFen}>
        {reduce.card ?? (looking ? explore.card(done ? nextButton : <Button onClick={explore.reset}>Back to the question</Button>) : question)}
        <MovesCard>{explore.tree}</MovesCard>
      </BoardPanel>
    </>
  )
}
