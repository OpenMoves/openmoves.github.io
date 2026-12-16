import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { Move } from 'chess.js'
import { TrainingBoard } from '../board/TrainingBoard'
import type { PracticeDoc } from '../pages/actions'
import type { Color } from '../pgn/types'
import { moveComments, uciOf } from '../repertoire'
import type { PracticeSettings } from '../storage/slots'
import { Footer } from '../ui/Chrome'
import { lineText, moveText, plural, sideName, timeAgo } from '../ui/format'
import { Logo } from '../ui/Logo'
import { LearnBar } from '../ui/SlotCard'
import { replayStart, type Exercise } from './deck'
import { TrainingControls } from './TrainingControls'
import { positionBefore } from './lines'
import { planTurns, playbackDelay, playbackSpeed } from './playback'
import { playMove, stopSounds, unlockAudio } from './sound'
import { countMoves, moveStatus, pickNext, summarize, type Attempt, type Outcome, type Progress } from './srs'

interface Props {
  color: Color
  doc: PracticeDoc
  deck: Exercise[]
  deepest: number
  settings: PracticeSettings
  saveFailed: boolean
  progress: Progress
  first: Exercise
  onSettings(settings: PracticeSettings): void
  onAnswer(key: string, outcome: Outcome): void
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
  saveFailed,
  onSettings,
  onAnswer,
  onExit,
}: Props) {
  const [round, setRound] = useState<{ item: Exercise | null; id: number; from: number | null }>(() => ({
    item: first,
    id: 0,
    from: replayStart(first, null),
  }))
  const [stats, setStats] = useState({ right: 0, learned: 0, wrong: 0 })
  const recent = useRef<Attempt[]>([])
  const [extra, setExtra] = useState(false)
  const sound = settings.sound !== false
  const counts = useMemo(() => {
    const now = Date.now()
    return countMoves(summarize(deck, progress, now), now)
  }, [deck, progress])

  const advance = (solved: Exercise | null = null, more = extra) => {
    const next = pickNext(deck, progress, Date.now(), recent.current, more)
    setRound({ item: next, id: round.id + 1, from: next ? replayStart(next, solved) : null })
  }

  // Keep the question on screen when possible. A narrower cap can remove it
  // entirely. Expanding the deck after catching up can make new moves available.
  const adjust = useEffectEvent(() => {
    if (!round.item || !deck.includes(round.item)) advance()
  })
  useEffect(() => {
    adjust()
  }, [deck])

  const remember = (item: Exercise, outcome: Outcome) => {
    recent.current = [{ item, outcome }, ...recent.current].slice(0, 4)
  }

  const miss = (key: string) => {
    onAnswer(key, 'wrong')
    // A missed lead-in needs its own retry. The target is counted on completion.
    if (key !== round.item?.key) {
      const earlier = deck.find((item) => item.key === key)
      if (earlier) remember(earlier, 'wrong')
    }
  }

  const finish = (item: Exercise, outcome: Outcome) => {
    // Misses are recorded immediately on the first error or hint.
    if (outcome !== 'wrong') onAnswer(item.key, outcome)
    setStats((s) => ({ ...s, [outcome]: s[outcome] + 1 }))
    remember(item, outcome)
  }

  const item = round.item
  return (
    <div
      className="trainer"
      onPointerDownCapture={() => {
        if (sound) unlockAudio(settings.soundSet)
      }}
    >
      <header className="topbar">
        <a className="brand small" href="#/practice" title="Your practice files">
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
          {doc.fileName}
        </span>
        <div className="top-actions">
          <button
            className="btn ghost sound-toggle"
            aria-label="Board sounds"
            aria-pressed={sound}
            title={sound ? 'Mute board sounds' : 'Enable board sounds'}
            onClick={() => {
              if (sound) stopSounds()
              else {
                unlockAudio(settings.soundSet)
                void playMove('e4', settings.soundSet)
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
            color={color}
            chapter={doc.rep.games.length > 1 ? doc.rep.titles[item.chapter] : null}
            settings={settings}
            progress={progress}
            onMiss={miss}
            onFinish={(outcome) => finish(item, outcome)}
            onNext={() => advance(item)}
          />
        ) : (
          <>
            <section className="drill-board">
              <TrainingBoard fen={doc.rep.roots[0].fen} color={color} enabled={false} onPlay={() => {}} />
            </section>
            <section className="card drill-task" aria-live="polite">
              <h2>{deck.length ? 'All caught up' : 'No moves at this depth'}</h2>
              <p className="muted">
                {!deck.length
                  ? 'Raise the depth to include a move from your repertoire.'
                  : Number.isFinite(counts.nextDue)
                    ? `Your next review is ${timeAgo(counts.nextDue)}. Keep practicing to revisit your weakest moves.`
                    : 'Every move at this depth has been reviewed.'}
              </p>
              <div className="row-actions">
                {deck.length > 0 && (
                  <button
                    className="btn primary"
                    onClick={() => {
                      setExtra(true)
                      advance(null, true)
                    }}
                  >
                    Keep practicing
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
          <TrainingControls settings={settings} onSettings={onSettings} deepest={deepest} />
          <label className="check">
            <input
              type="checkbox"
              checked={settings.autoNext !== false}
              onChange={(e) => onSettings({ ...settings, autoNext: e.target.checked })}
            />
            Next position automatically
          </label>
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
            {counts.learned} of {plural(counts.total, 'move')} learned · {counts.due} due · {counts.fresh} new
          </p>
          {saveFailed && <p className="warn">Could not save your practice data in this browser.</p>}
        </section>
      </main>
      <Footer />
    </div>
  )
}

interface QuestionProps {
  item: Exercise
  replayFrom: number | null
  color: Color
  chapter: string | null
  settings: PracticeSettings
  progress: Progress
  onMiss(key: string): void
  onFinish(outcome: Outcome): void
  onNext(): void
}

interface Flash {
  move: Move
  other: boolean
}

function Question({ item, replayFrom, color, chapter, settings, progress, onMiss, onFinish, onNext }: QuestionProps) {
  const { line } = item
  const [status] = useState(() => moveStatus(progress[item.key], Date.now()))
  const [turns] = useState(() => planTurns(item, status === 'new', replayFrom))
  const [index, setIndex] = useState(0)
  const turn = turns[index]
  const { ply, position, move } = turn
  const warmingUp = ply < item.ply
  const guided = !warmingUp && status === 'new' && settings.showNew
  const [requestedHint, setRequestedHint] = useState(0)
  const hint = guided ? 2 : requestedHint
  const [mistakes, setMistakes] = useState(0)
  const [flash, setFlash] = useState<Flash | null>(null)
  const [feedback, setFeedback] = useState('')
  const [done, setDone] = useState<Outcome | null>(null)
  const [playback, setPlayback] = useState(turn.playback)
  const replay = playback?.ply ?? null
  const replying = playback?.kind === 'reply'
  const speed = playbackSpeed(settings.playbackSpeed)
  const path = useRef<HTMLSpanElement>(null)
  const sound = settings.sound !== false
  const previous = line.moves[ply - 1]
  const missed = mistakes > 0 || (!guided && hint > 0)
  const busy = !!flash || replay != null || !!done
  const playSound = useEffectEvent((san: string) => {
    if (sound) void playMove(san, settings.soundSet)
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
          playSound(line.moves[played].san)
          setPlayback({ ...playback, ply: played + 1 })
        }
      },
      playbackDelay(played, ply, speed),
    )
    return () => clearTimeout(t)
  }, [line, ply, playback, speed])

  const next = useEffectEvent(onNext)
  useEffect(() => {
    if (!done || settings.autoNext === false) return
    const t = setTimeout(() => next(), done === 'right' ? 800 : 1350)
    return () => clearTimeout(t)
  }, [done, settings.autoNext])

  const play = (played: Move) => {
    if (busy) return
    const correct = played.lan === uciOf(move)
    const other = !correct && position.moves.some((m) => uciOf(m) === played.lan)
    if (sound) void playMove(played.san, settings.soundSet, !correct && !other)
    if (correct) {
      // Rehearsing a common opening mustn't advance its review date every time.
      if (warmingUp) {
        setIndex(index + 1)
        setPlayback(turns[index + 1].playback)
        setRequestedHint(0)
        setMistakes(0)
        setFeedback('')
        return
      }
      const outcome: Outcome = missed ? 'wrong' : guided ? 'learned' : 'right'
      setDone(outcome)
      onFinish(outcome)
      return
    }
    setFlash({ move: played, other })
    if (other) {
      setFeedback(`${played.san} is in your book too. Try the other continuation.`)
      return
    }
    if (!missed) onMiss(turn.key)
    setMistakes(mistakes + 1)
    if (mistakes >= 1 || (!warmingUp && status === 'new')) setRequestedHint(2)
    setFeedback(`${played.san} isn't in your repertoire here. Try again.`)
  }

  const giveHint = (level: number) => {
    if (busy || hint >= level) return
    if (!missed) onMiss(turn.key)
    setRequestedHint(level)
    setFeedback('')
  }
  const canReplay = ply > 0 && !done && !replying
  const toggleReplay = () => {
    if (canReplay && !flash) setPlayback(playback ? null : { kind: 'replay', ply: 0 })
  }
  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
    const t = e.target instanceof HTMLElement ? e.target : null
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable || t.closest('.promote'))) return
    if (done && (e.key === 'ArrowRight' || (e.key === 'Enter' && t?.tagName !== 'BUTTON'))) {
      e.preventDefault()
      onNext()
    } else if (e.key.toLowerCase() === 'h') giveHint(Math.min(2, hint + 1))
    else if (e.key.toLowerCase() === 'r') toggleReplay()
  })
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const otherMoves = position.moves.filter((m) => m !== move && m.from)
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
  const result = done === 'right' ? 'Correct' : done === 'learned' ? 'Learned' : 'Got it'
  const heading = done
    ? `${result} · ${moveText(move)}`
    : replying
      ? `${sideName(previous.color)} is playing…`
      : replay != null
        ? 'Replaying moves'
        : hint === 2
          ? `Play ${moveText(move)}`
          : `${sideName(color)} to move`
  const comments = done ? moveComments(move) : []

  return (
    <>
      <section className="drill-board">
        <TrainingBoard
          key={playback?.kind === 'replay' ? 'replay' : 'play'}
          color={color}
          fen={fen}
          last={last}
          speed={playback ? speed : 1}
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
              title={replay == null ? 'Replay the moves leading here (R)' : 'Skip to your turn (R)'}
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
          <span className={`badge reason-${warmingUp ? 'recall' : status}`}>
            {warmingUp ? 'Recall' : status === 'new' ? 'New' : status === 'due' ? 'Review' : 'Extra practice'}
          </span>
          <span>
            Move {move.moveNo}
            {warmingUp && ` · New at ${item.move.moveNo}`}
          </span>
          {chapter && <span title={chapter}>{chapter}</span>}
        </div>
        <h1 className={done ? 'learned-text' : undefined}>{heading}</h1>
        {done ? (
          <>
            <p className="muted">
              {done === 'right'
                ? `Next review ${timeAgo(progress[item.key].due)}.`
                : 'This move will come back soon for recall.'}
            </p>
            {comments.length > 0 && <p className="context">{comments.join(' ')}</p>}
            <button className="btn primary" onClick={onNext} title="Next position (Enter)">
              Next position →
            </button>
          </>
        ) : replying ? (
          <p className="muted">Your turn is next.</p>
        ) : replay != null ? (
          <>
            <p className="muted">Watch the move order leading to this position.</p>
            <div
              className="progress replay-progress"
              role="progressbar"
              aria-label="Moves replayed"
              aria-valuemin={0}
              aria-valuemax={ply}
              aria-valuenow={replay}
            >
              <div style={{ width: `${(replay / ply) * 100}%` }} />
            </div>
          </>
        ) : (
          <>
            <p className={feedback && mistakes ? 'error' : 'muted'}>
              {feedback ||
                (hint === 2
                  ? 'Follow the arrow. You’ll try it from memory later.'
                  : hint === 1
                    ? 'Move the highlighted piece.'
                    : otherMoves.length
                      ? `Find the alternative to ${otherMoves.map((m) => m.san).join(', ')}.`
                      : warmingUp
                        ? `Play your moves from memory to reach move ${item.move.moveNo}.`
                        : 'Play your repertoire move from memory.')}
            </p>
            <div className="row-actions">
              {hint < 2 ? (
                <>
                  <button className="btn" disabled={busy} onClick={() => giveHint(hint + 1)} title="Hint (H)">
                    {hint === 0 ? 'Hint' : 'Show move'} <kbd>H</kbd>
                  </button>
                  {hint === 0 && (
                    <button className="btn ghost" disabled={busy} onClick={() => giveHint(2)}>
                      Show move
                    </button>
                  )}
                </>
              ) : (
                <span className="small muted">Drag a piece or click two squares.</span>
              )}
            </div>
          </>
        )}
      </section>
    </>
  )
}
