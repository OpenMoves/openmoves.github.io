import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { Move } from 'chess.js'
import { TrainingBoard } from '../board/TrainingBoard'
import type { PracticeDoc } from '../pages/actions'
import type { Color } from '../pgn/types'
import { moveComments, uciOf } from '../repertoire'
import type { PracticeSettings } from '../storage/slots'
import { Footer } from '../ui/Chrome'
import { lineText, moveText, repertoireName, sideName, timeAgo } from '../ui/format'
import { Logo } from '../ui/Logo'
import { LearnBar, PracticeCounts } from '../ui/SlotCard'
import type { Exercise } from './deck'
import { comparisonKind, findConfusion } from './confusion'
import { isPaired, keepReviewPick, pairedReview, withinComparisonLimit, type ReviewPick } from './pairedReview'
import { PositionComparison } from './PositionComparison'
import { TrainingControls } from './TrainingControls'
import { positionBefore } from './lines'
import {
  deviationPlies,
  nextDelay,
  planTurns,
  playbackDelay,
  playbackSpeed,
  revealAfterMiss,
  reviewStart,
} from './playback'
import { playMove, stopSounds, unlockAudio } from './sound'
import {
  MAX_RETRY_GAP,
  countMoves,
  moveStatus,
  pickNext,
  summarize,
  type Attempt,
  type Outcome,
  type Progress,
} from './srs'

interface Props {
  color: Color
  doc: PracticeDoc
  deck: Exercise[]
  deepest: number
  settings: PracticeSettings
  saveFailed: boolean
  progress: Progress
  first: Exercise
  startExtra: boolean
  onSettings(settings: PracticeSettings): void
  onAnswer(key: string, outcome: Outcome, confusedWith?: string): void
  onExit(): void
}

export function Trainer({
  color,
  doc,
  deck,
  deepest,
  progress,
  settings,
  first,
  startExtra,
  saveFailed,
  onSettings,
  onAnswer,
  onExit,
}: Props) {
  const replies = useRef(new Map<string, string>())
  const [round, setRound] = useState(() => {
    const pick: ReviewPick =
      settings.comparePositions === false
        ? { item: first }
        : pairedReview(deck, progress, first, null, false, settings.compareSquares, [], settings)
    return {
      pick,
      id: 0,
      from: reviewStart(first, null, settings.replayScope),
      changes: deviationPlies(first, new Map()),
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
  const [stats, setStats] = useState({ right: 0, learned: 0, wrong: 0 })
  const recent = useRef<Attempt[]>([])
  const [extra, setExtra] = useState(startExtra)
  const sound = settings.sound !== false
  const counts = useMemo(() => {
    const now = Date.now()
    return countMoves(summarize(deck, progress, now), now)
  }, [deck, progress])

  const advance = (solved: Exercise | null = null, more = extra) => {
    const next = pickNext(deck, progress, Date.now(), recent.current, more, settings)
    const pick =
      settings.comparePositions === false
        ? { item: next }
        : pairedReview(
            deck,
            progress,
            next,
            round.pick,
            Math.random() < 0.5,
            settings.compareSquares,
            recent.current,
            settings,
          )
    setRound({
      pick,
      id: round.id + 1,
      from: pick.item ? reviewStart(pick.item, solved, settings.replayScope) : null,
      changes: pick.item ? deviationPlies(pick.item, replies.current) : new Set<number>(),
    })
  }

  // Keep the question on screen when possible. A narrower cap can remove it
  // entirely. Expanding the deck after catching up can make new moves available.
  const adjust = useEffectEvent(() => {
    if (item && deck.includes(item) && !round.pick.pending && !compareWith) return
    const pick = keepReviewPick(deck, round.pick)
    if (pick) setRound({ ...round, pick })
    else advance()
  })
  useEffect(() => {
    adjust()
  }, [deck])

  const remember = (item: Exercise, outcome: Outcome) => {
    recent.current = [{ item, outcome }, ...recent.current].slice(0, MAX_RETRY_GAP)
  }

  const miss = (key: string, playedUci?: string) => {
    const target = key === item?.key ? item : deck.find((p) => p.key === key)
    // Detect move orders for inline feedback even if the player skips those pairs.
    const other =
      playedUci && target && !paired && settings.comparePositions !== false
        ? findConfusion(deck, progress, target, playedUci, settings.compareSquares, true)
        : null
    const moveOrder = !!(target && other && comparisonKind(target, other) === 'order')
    onAnswer(key, 'wrong', moveOrder && !settings.compareMoveOrders ? undefined : other?.key)
    // A missed lead-in needs its own retry. The target is counted on completion.
    if (target && target !== item) remember(target, 'wrong')
    return moveOrder
  }

  const finish = (item: Exercise, outcome: Outcome) => {
    // Misses are recorded immediately on the first error or hint.
    if (outcome !== 'wrong') onAnswer(item.key, outcome)
    setStats((s) => ({ ...s, [outcome]: s[outcome] + 1 }))
    remember(item, outcome)
  }

  return (
    <div
      className="trainer"
      onPointerDownCapture={() => {
        if (sound) unlockAudio(settings.soundSet)
      }}
    >
      <header className="topbar">
        <a className="brand small" href="#/practice" title="Back to your repertoires">
          <Logo size={24} />
          <span>OpenUp</span>
        </a>
        <span className="side-chip">
          <svg viewBox="0 0 40 40" width="18" height="18" aria-hidden="true">
            <use href={`#op-${color}k`} />
          </svg>
          {sideName(color)}
        </span>
        <span className="file-chip" title={doc.fileName}>
          {repertoireName(doc.fileName)}
        </span>
        <div className="top-actions">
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
          <button className="btn" onClick={onExit}>
            End session
          </button>
        </div>
      </header>

      <main className="drill-grid">
        {item ? (
          <Question
            key={round.id}
            item={item}
            replayFrom={round.from}
            changes={round.changes}
            paired={paired}
            compareWith={paired ? compareWith : undefined}
            color={color}
            chapter={doc.rep.games.length > 1 ? doc.rep.titles[item.chapter] : null}
            settings={settings}
            progress={progress}
            onReply={(key, uci) => replies.current.set(key, uci)}
            onMiss={miss}
            onFinish={(outcome) => finish(item, outcome)}
            onNext={() => advance(item)}
          />
        ) : (
          <>
            <section className="drill-board">
              <TrainingBoard
                {...boardPreferences(settings)}
                fen={doc.rep.roots[0].fen}
                color={color}
                enabled={false}
                onPlay={() => {}}
              />
            </section>
            <section className="card drill-task" aria-live="polite">
              <h2>
                {deck.length
                  ? 'No reviews due'
                  : settings.chapters?.length === 0
                    ? 'Pick a chapter'
                    : 'No moves at this depth'}
              </h2>
              {Number.isFinite(counts.nextDue) && <p className="muted">Next review {timeAgo(counts.nextDue)}.</p>}
              <div className="row-actions">
                {deck.length > 0 && (
                  <button
                    className="btn primary"
                    onClick={() => {
                      setExtra(true)
                      advance(null, true)
                    }}
                  >
                    Extra practice
                  </button>
                )}
                <button className="btn" onClick={onExit}>
                  Overview
                </button>
              </div>
            </section>
          </>
        )}

        <section className="card drill-settings">
          <TrainingControls settings={settings} onSettings={onSettings} deepest={deepest} titles={doc.rep.titles} />
        </section>

        <section className="card drill-stats">
          <h2>This session</h2>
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
          <LearnBar counts={counts} />
          <p className="muted small">
            <PracticeCounts counts={counts} />
          </p>
          {saveFailed && <p className="warn">Couldn’t save your progress. Check your browser’s storage settings.</p>}
        </section>
      </main>
      <Footer />
    </div>
  )
}

function boardPreferences({ coordinates, showLegalMoves, highlightLastMove }: PracticeSettings) {
  return { coordinates, showLegalMoves, highlightLastMove }
}

interface QuestionProps {
  item: Exercise
  replayFrom: number | null
  changes: ReadonlySet<number>
  paired: boolean
  compareWith?: Exercise
  color: Color
  chapter: string | null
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
  item,
  replayFrom,
  changes,
  paired,
  compareWith,
  color,
  chapter,
  settings,
  progress,
  onReply,
  onMiss,
  onFinish,
  onNext,
}: QuestionProps) {
  const { line } = item
  const [status] = useState(() => moveStatus(progress[item.key], Date.now()))
  const [turns] = useState(() => planTurns(item, status === 'new', replayFrom, settings))
  const [index, setIndex] = useState(0)
  const turn = turns[index]
  const { ply, position, move } = turn
  const warmingUp = ply < item.ply
  const guided = !warmingUp && status === 'new' && settings.showNew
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
    if (!flash) return
    const t = setTimeout(() => setFlash(null), 600)
    return () => clearTimeout(t)
  }, [flash])
  useEffect(() => {
    const el = path.current
    if (el) el.scrollTop = el.scrollHeight
  }, [ply, replay, done])
  useEffect(() => {
    if (!playback) return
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
  }, [line, ply, playback, speed, changed, settings.pauseMs])

  // Give the player time to study the two positions, even with auto-advance on.
  const proceed = () => {
    if (compareWith && !comparing) setComparing(true)
    else onNext()
  }
  const next = useEffectEvent(proceed)
  useEffect(() => {
    if (!done || viewingComparison || settings.autoNext === false) return
    const t = setTimeout(() => next(), nextDelay(settings.advanceDelay, done === 'right'))
    return () => clearTimeout(t)
  }, [done, viewingComparison, settings.autoNext, settings.advanceDelay])

  const play = (played: Move) => {
    if (busy) return
    const correct = played.lan === uciOf(move)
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
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
    const t = e.target instanceof HTMLElement ? e.target : null
    if (t && (/^(INPUT|TEXTAREA|SELECT|SUMMARY)$/.test(t.tagName) || t.isContentEditable || t.closest('.promote')))
      return
    if (done && (e.key === 'ArrowRight' || (e.key === 'Enter' && t?.tagName !== 'BUTTON'))) {
      e.preventDefault()
      proceed()
    } else if (e.key.toLowerCase() === 'h') giveHint(Math.min(2, hint + 1))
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

  const otherMoves = position.moves.filter((m) => m !== move && m.from)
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
      : hint === 0 && otherMoves.length
        ? `Find an alternative to ${otherMoves.map((m) => m.san).join(', ')}.`
        : null
  const mark = flash
    ? { sq: flash.move.to, tone: flash.other ? ('other' as const) : ('wrong' as const) }
    : done
      ? { sq: move.to, tone: 'right' as const }
      : replay == null && hint === 1
        ? { sq: move.from, tone: 'hint' as const }
        : undefined
  const last = replay != null ? line.moves[replay - 1] : (flash?.move ?? (done ? move : previous))
  const fen =
    replay != null ? positionBefore(line, replay).fen : (flash?.move.after ?? (done ? move.fen : position.fen))
  const shown = line.moves.slice(0, replay ?? (done ? ply + 1 : ply))
  let heading = `${sideName(color)} to move`
  if (done) heading = done === 'right' ? `Correct · ${moveText(move)}` : moveText(move)
  else if (replying) heading = `${sideName(previous.color)} plays ${previous.san}`
  else if (changed && replay != null) heading = moveText(line.moves[replay - 1])
  else if (replay != null) heading = 'Replay'
  else if (hint === 2) heading = `Play ${moveText(move)}`
  else if (feedback) heading = feedback.other ? 'Try another move' : 'Try again'
  const comments = done ? moveComments(move) : []
  const reason = warmingUp ? 'recall' : paired ? 'due' : status

  return (
    <>
      <section className="drill-board">
        <TrainingBoard
          {...boardPreferences(settings)}
          key={playback?.kind === 'replay' ? 'replay' : 'play'}
          color={color}
          fen={fen}
          last={last}
          speed={changed ? speed * 0.7 : playback ? speed : 1}
          enabled={!busy}
          arrow={!busy && hint === 2 ? move : undefined}
          mark={mark}
          onPlay={play}
        />
        <div className="drill-path">
          <span ref={path}>{shown.length ? lineText(shown) : 'Starting position'}</span>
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
      </section>
      <section className="card drill-task" aria-live="polite">
        <div className="drill-context">
          <span className={`badge reason-${reason}`}>
            {warmingUp ? 'Warm-up' : reason === 'new' ? 'New' : reason === 'due' ? 'Review' : 'Extra practice'}
          </span>
          {warmingUp && (
            <span>
              Move {move.moveNo} of {item.move.moveNo}
            </span>
          )}
          {chapter && <span title={chapter}>{chapter}</span>}
        </div>
        <h1 className={done ? 'learned-text' : undefined}>{heading}</h1>
        {done ? (
          <>
            {done === 'right' && <p className="muted">Next review {timeAgo(progress[item.key].due)}.</p>}
            {comments.length > 0 && <p className="context">{comments.join(' ')}</p>}
            <button
              className="btn primary"
              onClick={proceed}
              title={compareWith ? 'Compare positions (Enter)' : 'Next position (Enter)'}
            >
              {compareWith ? 'Compare positions →' : 'Next →'}
            </button>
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
            {hint < 2 && (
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
      </section>
    </>
  )
}
