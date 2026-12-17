import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import type { Move } from 'chess.js'
import { TrainingBoard } from '../board/TrainingBoard'
import type { PracticeDoc } from '../pages/actions'
import type { Color } from '../pgn/types'
import { uciOf, type RNode } from '../repertoire'
import { routeHref } from '../router'
import { store, type PracticeSettings } from '../storage/slots'
import { Footer, ToolNav } from '../ui/Chrome'
import { EngineArea, EvalFrame } from '../ui/Evaluation'
import { lineText, moveText, plural, sideName, timeAgo } from '../ui/format'
import { Logo } from '../ui/Logo'
import { NextButton } from '../ui/NextButton'
import { useAutoAdvance } from './useAutoAdvance'
import { moreReview, nextInSession, positionSession, reviewFinished, sessionProgress, type Session } from './session'
import type { Exercise } from './deck'
import { comparisonKind, findConfusion } from './confusion'
import { isPaired, keepReviewPick, withinComparisonLimit } from './pairedReview'
import { PositionComparison } from './PositionComparison'
import { StartOptions, TrainingControls } from './TrainingControls'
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
  type StartOverride,
} from './playback'
import { playMove, stopSounds, unlockAudio } from './sound'
import { moveStatus, type Attempt, type Outcome, type Progress } from './srs'

interface Props {
  color: Color
  doc: PracticeDoc
  deck: Exercise[]
  deepest: number
  settings: PracticeSettings
  saveFailed: boolean
  /** Another tab reset this progress or removed the repertoire. */
  progressNotice?: string
  progress: Progress
  session: Session
  onSettings(settings: PracticeSettings): void
  onAnswer(key: string, outcome: Outcome, confusedWith?: string): void
  onSave(): Promise<boolean>
  onExit(notice?: string): void
}

export function Trainer({
  color,
  doc,
  deck,
  deepest,
  progress,
  settings,
  session: initialSession,
  saveFailed,
  progressNotice,
  onSettings,
  onAnswer,
  onSave,
  onExit,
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
  const [start] = useState({ deck, progress })
  // A review that runs out goes on with the moves due now that it hasn't asked yet.
  const [more, setMore] = useState<Exercise[]>([])
  const session = useMemo(() => {
    const base = initialSession.mode !== 'learn' || deck === start.deck ? initialSession
      : { ...initialSession, items: deck.filter(item => !start.progress[item.key]) }
    return more.length ? { ...base, items: [...base.items, ...more] } : base
  }, [initialSession, deck, start, more])

  const replies = useRef(new Map<string, string>())
  const [round, setRound] = useState(() => {
    const pick = nextInSession(session, deck, progress, [], null, settings, Date.now())
    return {
      pick,
      id: 0,
      from: pick.item ? reviewStart(pick.item, null, settings.replayScope) : null,
      changes: pick.item ? deviationPlies(pick.item, new Map()) : new Set<number>(),
    }
  })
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
  const [warmupMisses, setWarmupMisses] = useState(0)
  const { completed, stats, retries } = sessionProgress(session, history)
  const retriesLeft = retries.size && item ? deck.filter((p) => retries.has(p.key)).length : 0
  const sound = settings.sound !== false

  const advance = (solved: Exercise | null = null) => {
    const now = Date.now()
    let pick = nextInSession(session, deck, progress, history, round.pick, settings, now)
    if (!pick.item && session.mode === 'review' && !session.replies) {
      // No stop between rounds. Moves asked in this review, including misses, wait for the next one.
      const batch = moreReview(deck, progress, now, new Set(history.map((a) => a.item.key)))
      if (batch.length) {
        setMore([...more, ...batch])
        pick = nextInSession({ ...session, items: [...session.items, ...batch] }, deck, progress, history, round.pick, settings, now)
      }
    }
    setRound({
      pick,
      id: round.id + 1,
      from: pick.item ? reviewStart(pick.item, solved, settings.replayScope) : null,
      changes: pick.item ? deviationPlies(pick.item, replies.current) : new Set<number>(),
    })
  }

  // Narrowing depth or chapters can remove the current question.
  const adjust = useEffectEvent(() => {
    if (!item || session.replies || (deck.includes(item) && !round.pick.pending && !compareWith)) return
    const pick = keepReviewPick(deck, round.pick)
    if (pick) setRound({ ...round, pick })
    else advance()
  })
  useEffect(() => {
    adjust()
  }, [deck])

  // Nothing left to ask: back to the repertoire's page, with what happened. The final answer
  // and any comparison stay visible until the usual Next. Learning is never started from here.
  const finished = useEffectEvent(() => reviewFinished(session, history, deck, progress, Date.now()))
  useLayoutEffect(() => {
    if (item || leaving) return
    if (session.mode === 'review') onExit(finished())
    else if (session.mode === 'learn') onExit('No more new moves in this selection.')
    else if (completed < session.items.length) onExit('No more moves in this drill for the current selection.')
    else onExit(session.mode === 'target' ? 'Move studied.' : 'Extra review finished.')
  }, [item, session, completed, leaving, onExit])

  const miss = (key: string, playedUci?: string) => {
    if (session.replies) return false
    if (key !== item?.key) setWarmupMisses((n) => n + 1)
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
    if (!session.replies && outcome !== 'wrong') onAnswer(item.key, outcome)
    setHistory((recent) => [{ item, outcome }, ...recent])
  }

  return (
    <div
      className="trainer"
      onPointerDownCapture={() => {
        if (sound) unlockAudio(settings.soundSet)
      }}
    >
      <header className="topbar">
        <a className="brand small" href="#/practice" onClick={follow} aria-label="OpenMoves, back to your repertoires">
          <Logo size={24} />
          <span>OpenMoves</span>
        </a>
        <ToolNav page="practice" onNavigate={follow} />
        <div className="session-controls">
          <span className="side-chip">
            <svg viewBox="0 0 40 40" width="18" height="18" aria-hidden="true">
              <use href={`#op-${color}k`} />
            </svg>
            {sideName(color)}
          </span>
          <button className="link small" onClick={() => leave(routeHref({ page: 'reduce', ...doc.slot, editPractice: true }))}>
            Reduce this repertoire
          </button>
          <div className="top-actions">
            <SoundToggle settings={settings} onSettings={onSettings} />
            {item && (
              <button className="btn" onClick={() => onExit()}>
                End session
              </button>
            )}
          </div>
        </div>
      </header>
      {leaving && (
        <LeaveSession
          {...leaving}
          active={!!item}
          onStay={() => setLeaving(null)}
          onRetry={() => leave(leaving.href)}
        />
      )}

      <main className={item ? 'drill-grid' : 'drill-grid session-end'}>
        {item ? (
          <Question
            key={round.id}
            paused={!!leaving}
            item={item}
            retry={session.mode === 'learn' && history.some((a) => a.item.key === item.key)}
            startOverride={round.id === 0 ? session.startOverride : undefined}
            replayFrom={round.from}
            changes={round.changes}
            paired={paired}
            compareWith={paired ? compareWith : undefined}
            color={color}
            titles={doc.rep.titles}
            replies={session.replies}
            settings={settings}
            progress={progress}
            onReply={(key, uci) => replies.current.set(key, uci)}
            onMiss={miss}
            onFinish={(outcome) => finish(item, outcome)}
            onNext={() => advance(item)}
          />
        ) : null}

        <section className="card drill-stats">
          <h2>
            {completed} of {session.items.length} {session.mode === 'learn' ? 'new ' : ''}
            {session.items.length === 1 ? 'move' : 'moves'} studied
          </h2>
          <div className="session-tally">
            <span>
              <strong>{stats.right}</strong> Recalled
            </span>
            <span>
              <strong>{stats.learned}</strong> Shown
            </span>
            <span>
              <strong>{stats.wrong}</strong> Missed
            </span>
          </div>
          {retriesLeft > 0 && <p className="muted">{plural(retriesLeft, 'retry', 'retries')} left</p>}
          {warmupMisses > 0 && <p className="muted">{plural(warmupMisses, 'warm-up miss', 'warm-up misses')}</p>}
          {saveFailed && <p className="warn">Couldn’t save your progress. Check your browser’s storage settings.</p>}
          {progressNotice && <p className="warn" role="status">{progressNotice}</p>}
        </section>
        {item && (
          <details className="card live-settings">
            <summary>Study settings</summary>
            <div className="drill-settings">
              <StartOptions settings={settings} onSettings={onSettings} />
              <TrainingControls settings={settings} onSettings={onSettings} deepest={deepest} titles={doc.rep.titles} />
            </div>
          </details>
        )}
      </main>
      <Footer />
    </div>
  )
}

/** Shared by Study sessions and Practice. Only the preference is saved. */
export function SoundToggle({ settings, onSettings }: Pick<Props, 'settings' | 'onSettings'>) {
  const sound = settings.sound !== false
  return (
    <button
      className="btn ghost sound-toggle"
      aria-label="Board sounds"
      aria-pressed={sound}
      title={sound ? 'Mute board sounds' : 'Unmute board sounds'}
      onClick={() => {
        if (sound) stopSounds()
        else {
          unlockAudio(settings.soundSet)
          void playMove('e4', settings.soundSet, false, settings.volume)
        }
        onSettings({ ...settings, sound: !sound })
      }}
    >
      <svg
        viewBox="0 0 24 24"
        width="19"
        height="19"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M3 9h4l5-4v14l-5-4H3z" />
        <path d={sound ? 'M15.5 8.5a5 5 0 0 1 0 7M18.5 5a9.5 9.5 0 0 1 0 14' : 'M16 9l6 6m0-6-6 6'} />
      </svg>
      <span>{sound ? 'Sound on' : 'Sound off'}</span>
    </button>
  )
}

function LeaveSession({ active, href, saved, onStay, onRetry }: {
  active: boolean
  href: string
  saved: Promise<boolean>
  onStay(): void
  onRetry(): void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [status, setStatus] = useState<'saving' | 'saved' | 'failed'>('saving')
  useLayoutEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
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
    <dialog className="dialog ask" ref={dialog} aria-labelledby="leave-title" aria-describedby="leave-message"
      onCancel={e => { e.preventDefault(); onStay() }}>
      <div className="dialog-inner">
        <h2 id="leave-title">{active ? 'End this session?' : 'Leave review?'}</h2>
        <div className="ask-body" id="leave-message" role="status">
          {status === 'saving' ? 'Saving progress…'
            : status === 'failed' ? 'Couldn’t save progress or settings. Leaving now may lose changes.'
            : store().persistent ? 'Your progress is saved. This session won’t resume.'
            : 'Progress stays in this tab until reload. This session won’t resume.'}
        </div>
        <footer className="dialog-foot">
          <button className="btn" onClick={onStay}>{active ? 'Keep studying' : 'Stay here'}</button>
          {status === 'failed' ? (
            <>
              <button className="btn danger" onClick={() => { location.hash = href }}>Leave without saving</button>
              <button className="btn primary" onClick={() => { setStatus('saving'); onRetry() }}>Retry</button>
            </>
          ) : (
            <button className="btn primary" disabled={status === 'saving'} onClick={() => { location.hash = href }}>
              {active ? 'End and leave' : 'Leave'}
            </button>
          )}
        </footer>
      </div>
    </dialog>
  )
}

function boardPreferences({ coordinates, showLegalMoves, highlightLastMove }: PracticeSettings) {
  return { coordinates, showLegalMoves, highlightLastMove }
}

interface AnalysisProps {
  prepared: RNode[]
  color: Color
  settings: PracticeSettings
  previous?: { from: string; to: string }
  practicing: boolean
  loading: boolean
  onNext(): void
  children(turn: {
    board: ReactNode
    /** The position the board shows. */
    fen: string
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
  const session = useMemo(() => positionSession(props.prepared), [props.prepared])
  return (
    <Question
      analysis={props}
      item={session.items[0]}
      replies={session.replies}
      startOverride={session.startOverride}
      replayFrom={null}
      changes={new Set()}
      retry={false}
      paired={false}
      color={props.color}
      titles={[]}
      settings={props.settings}
      progress={{}}
      onReply={() => {}}
      onMiss={() => false}
      onFinish={() => {}}
      onNext={props.onNext}
    />
  )
}

interface QuestionProps {
  paused?: boolean
  analysis?: AnalysisProps
  item: Exercise
  retry: boolean
  startOverride?: StartOverride
  replayFrom: number | null
  changes: ReadonlySet<number>
  paired: boolean
  compareWith?: Exercise
  color: Color
  titles: string[]
  replies?: Exercise[]
  settings: PracticeSettings
  progress: Progress
  onReply(key: string, uci: string): void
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
  item: target,
  retry,
  startOverride,
  replayFrom,
  changes,
  paired,
  compareWith,
  color,
  titles,
  replies,
  settings,
  progress,
  onReply,
  onMiss,
  onFinish,
  onNext,
}: QuestionProps) {
  const [holdPosition, setHoldPosition] = useState(false)
  const [answer, setAnswer] = useState<Exercise>()
  const item = answer ?? target
  const chapter = titles.length > 1 ? titles[item.chapter] : null
  const { line } = item
  const [status] = useState(() => moveStatus(progress[item.key], Date.now()))
  const [turns] = useState(() => planTurns(item, status === 'new', replayFrom, settings, startOverride))
  const [index, setIndex] = useState(0)
  const turn = turns[index]
  const { ply, position, move } = answer ?? turn
  const warmingUp = ply < item.ply
  const guided = !replies && !warmingUp && status === 'new' && settings.showNew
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
  const sound = settings.sound !== false
  const previous = line.moves[ply - 1]
  const missed = mistakes > 0 || requestedHint > 0
  // Turning off guidance after seeing the arrow isn't an unaided recall.
  const shownAnswer = useRef(false)
  useEffect(() => {
    if (guided && !playback && !done) shownAnswer.current = true
  }, [guided, playback, done])
  const busy = !!flash || replay != null || !!done
  const playStep = useEffectEvent((i: number) => {
    const step = line.moves[i]
    // A shortened or skipped replay mustn't replace a reply the player actually saw.
    const before = positionBefore(line, i)
    if (item.opponentForks.has(before)) {
      const uci = uciOf(step)
      if (uci) onReply(before.key, uci)
    }
    if (sound) void playMove(step.san, settings.soundSet, false, settings.volume)
  })

  useEffect(() => {
    if (paused || !flash) return
    const t = setTimeout(() => setFlash(null), 600)
    return () => clearTimeout(t)
  }, [paused, flash])
  useEffect(() => {
    const el = path.current
    if (el) el.scrollTop = el.scrollHeight
  }, [ply, replay, done])
  useEffect(() => {
    if (paused || !playback) return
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
  }, [paused, line, ply, playback, speed, changed, settings.pauseMs])

  // Give the player time to study the two positions, even with auto-advance on.
  const proceed = () => {
    if (compareWith && !comparing) setComparing(true)
    else onNext()
  }
  const notes = done ? questionNotes(item, replies ? null : settings.chapters) : []
  const continuation = analysis && done && move.pos.moves.some((m) => m.enabled && m.from) ? move : undefined
  const explanation = notes.map((note) => note.text).join(' ')
  const delay = done && !continuation && !holdPosition && !viewingComparison && settings.autoNext === true
    ? nextDelay(settings.advanceDelay, done === 'right', explanation)
    : null
  useAutoAdvance(paused ? null : delay, proceed)

  const play = (played: Move) => {
    if (paused || busy) return
    const accepted = replies?.find((reply) => uciOf(reply.move) === played.lan)
    const correct = !!accepted || played.lan === uciOf(move)
    const other = !correct && position.moves.some((m) => uciOf(m) === played.lan)
    if (sound) void playMove(played.san, settings.soundSet, !correct && !other, settings.volume)
    if (correct) {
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
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (paused || e.defaultPrevented || e.isComposing || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
    const t = e.target instanceof HTMLElement ? e.target : null
    if (t && (/^(INPUT|TEXTAREA|SELECT|SUMMARY)$/.test(t.tagName) || t.isContentEditable || t.closest('.promote')))
      return
    if ((!analysis || analysis.practicing) && e.key.toLowerCase() === 'h') giveHint(Math.min(2, hint + 1))
    else if (e.key.toLowerCase() === 'r') toggleReplay()
  })
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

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
  const shown = line.moves.slice(0, replay ?? (done ? ply + 1 : ply))
  let heading = `${sideName(color)} to move`
  if (done && analysis) heading = `In prep · ${moveText(move)}`
  else if (done) heading = done === 'right' ? `Correct · ${moveText(move)}` : moveText(move)
  else if (replying) heading = `${sideName(previous.color)} plays ${previous.san}`
  else if (changed && replay != null) heading = moveText(line.moves[replay - 1])
  else if (replay != null) heading = 'Replay'
  else if (hint === 2 && !reviewing) heading = `Play ${moveText(move)}`
  else if (feedback) heading = feedback.other ? 'Try another move' : 'Try again'
  const reason = warmingUp ? 'recall' : paired ? 'due' : status

  const board = (
    <TrainingBoard
      {...boardPreferences(settings)}
      key={playback?.kind === 'replay' ? 'replay' : 'play'}
      color={color}
      fen={fen}
      last={last}
      speed={changed ? speed * 0.7 : playback ? speed : 1}
      enabled={!busy}
      arrow={!reviewing && !busy && hint === 2 ? move : undefined}
      mark={mark}
      onPlay={play}
    />
  )
  const route = (
    <div className="drill-path">
      <span ref={path}>
        {replies && shown.length > 0 && 'Repertoire line · '}
        {shown.length ? lineText(shown) : 'Starting position'}
      </span>
      {canReplay && (
        <button
          className="link"
          title={replay == null ? 'Replay from the start (R)' : 'Skip to your turn (R)'}
          disabled={!!flash}
          onClick={toggleReplay}
        >
          {replay == null ? '↻ Replay' : 'Skip replay'}
        </button>
      )}
    </div>
  )
  const Heading = analysis ? 'h2' : 'h1'
  const response = (
    <>
      <Heading className={done ? 'learned-text' : undefined}>{heading}</Heading>
      {done ? (
        <>
          {done === 'right' && !replies && <p className="muted">Next review {timeAgo(progress[item.key].due)}.</p>}
          {explanation && (
            <div className="context" role="group" aria-label="PGN comments" tabIndex={0}>
              {notes.map(({ label, text }) => (
                <p key={label}>
                  <strong>{label}</strong> {text}
                </p>
              ))}
            </div>
          )}
          {!analysis && (
            <NextButton
              className="btn primary"
              onClick={proceed}
              title={compareWith ? 'Compare positions' : 'Next position'}
            >
              {compareWith ? 'Compare positions →' : 'Next →'}
            </NextButton>
          )}
        </>
      ) : replay != null ? (
        !replying && (
          <div
            className="progress replay-progress"
            role="progressbar"
            aria-label="Moves replayed"
            aria-valuemin={0}
            aria-valuemax={ply - start}
            aria-valuenow={replay - start}
          >
            <div style={{ width: `${((replay - start) / (ply - start)) * 100}%` }} />
          </div>
        )
      ) : (
        <>
          {prompt && <p className={feedback && !feedback.other ? 'error' : 'muted'}>{prompt}</p>}
          {!reviewing && hint < 2 && (
            <div className="row-actions">
              <button className="btn" disabled={busy} onClick={() => giveHint(hint + 1)} title="Hint (H)">
                {hint === 0 ? 'Hint' : 'Show move'} <kbd>H</kbd>
              </button>
              {hint === 0 && (
                <button className="btn ghost" disabled={busy} onClick={() => giveHint(2)}>
                  Show move
                </button>
              )}
            </div>
          )}
        </>
      )}
    </>
  )
  if (analysis)
    return analysis.children({ board, fen, path: route, feedback: response, busy, done: !!done, continuation, play })
  return (
    <>
      <section className="drill-board">
        <EvalFrame area="practice" fen={fen} orientation={color}>
          {board}
        </EvalFrame>
        {route}
      </section>
      <section className="card drill-task" aria-live="polite">
        <EngineArea area="practice" fen={fen} place="top" />
        <div className="drill-context">
          <span className={`badge reason-${reason}`}>
            {replies
              ? 'From your game · Unscored'
              : warmingUp
                ? 'Warm-up'
                : reason === 'new'
                  ? 'New'
                  : reason === 'due'
                    ? retry
                      ? 'Retry'
                      : 'Review'
                    : 'Extra review'}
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
    </>
  )
}
