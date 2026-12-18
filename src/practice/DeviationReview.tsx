// Review: your mistakes after your opponent left your repertoire first. Laid out like Last few
// encounters: the positions where you made a mistake, most mistakes first, with the board, your
// moves and Stockfish's, and the games that reached each position. You can play a move on the
// board: Stockfish judges it like the moves from your games. Viewing, playing and scoring never
// change a repertoire. Adding a response is a separate, confirmed step (see addResponse.ts).

import { Chess, type Move } from 'chess.js'
import { useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { TrainingBoard } from '../board/TrainingBoard'
import { useAnalysis, type Target } from '../engine/analysis'
import { formatScore } from '../engine/score'
import type { Color } from '../pgn/types'
import { getLive, type PNode, type Repertoire } from '../repertoire'
import { StaleDataError } from '../storage/kv'
import { store, type PracticeSettings, type Slot } from '../storage/slots'
import { Arrow, type BoardArrow } from '../ui/Board'
import { ask } from '../ui/dialogs'
import { BoardEngine, EvalFrame } from '../ui/Evaluation'
import { moveText, plural, shortLineText, sideName } from '../ui/format'
import { NextButton } from '../ui/NextButton'
import { Tip } from '../ui/Tip'
import { AdditionError, applyAddition, planAddition, type AdditionPlan, type Note } from './addResponse'
import { MoveEntry } from './Continuation'
import type { CheckedGame } from './gameCheck'
import {
  assessReply,
  evaluationPlan,
  gameLink,
  groupDeviations,
  MISTAKE_CP,
  preparedReplies,
  rankMistakes,
  replyPositions,
  scanCounts,
  SCORE_DEPTHS,
  type Counted,
  type MateChange,
  type MoveVerdict,
  type PlayedMove,
  type PositionMistakes,
  type ReplyMove,
  type ReplyVisit,
} from './opponentDeviations'
import { useScoreDepth } from './ReviewOptions'
import { gameLabel, StartingBoard } from './reviewParts'
import { playMove, unlockAudio } from './sound'

export interface BookPart {
  slot: Slot
  name: string
  rep: Repertoire
}

interface Props {
  rows: readonly CheckedGame[]
  color: Color
  /** Your moves after the deviation to check. */
  window: number
  settings?: PracticeSettings
  /** Set while games are still being read or compared. */
  loading?: string
  partial?: string
  /** Warnings and errors, shown below the board. */
  notices?: ReactNode
  /** The selected repertoires, each on its own, for adding a response. */
  parts: BookPart[]
  /** After a response was saved. The rows shown were checked before it. */
  onAdded(message: string): void
  /** Saved games: their name. These results then fill Review's stage, with the summary and the
   * games below the board. Without it (a PGN or custom search), they sit in its results panel. */
  label?: string
}

/** Positions handed to Stockfish at a time, most urgent first. The rest follow as these finish. */
const AHEAD = 24

const done = (engine: ReturnType<typeof useAnalysis>, t: Target) => {
  const a = engine.get(t)
  return !!a && a.movesDone && a.bestDone
}
const targetKey = (t: Target) => t.depth + '|' + t.fen + '|' + t.moves.join(',')

function pawns(cp: number) {
  return (cp / 100).toFixed(cp < 1000 ? 2 : 1)
}

function verdictText(v: MoveVerdict): string {
  if (v.status !== 'scored') return v.status === 'pending' ? 'Not scored yet' : 'No score available'
  const best = v.loss !== 0 ? `, best ${v.best.san} ${formatScore(v.best.score)}` : ''
  return `${formatScore(v.played)} for you${best} · depth ${v.depth}`
}

/** Forced mates are compared by kind, never as a pawn loss. */
const MATE_LABEL: Record<MateChange, { label: string; tone: string }> = {
  'misses mate': { label: 'Missed mate', tone: 'q-bad' },
  'allows mate': { label: 'Allows mate', tone: 'q-bad' },
  'keeps mate': { label: 'Still mates', tone: 'q-best' },
  'finds mate': { label: 'Finds mate', tone: 'q-best' },
  'escapes mate': { label: 'Avoids mate', tone: 'q-best' },
  'mated anyway': { label: 'Mated anyway', tone: 'q-dubious' },
}

function VerdictChip({ verdict }: { verdict: MoveVerdict }) {
  if (verdict.status !== 'scored') {
    return <span className="eval dev-chip muted" title={verdictText(verdict)}>
      {verdict.status === 'pending' ? 'Not scored' : 'No score'}
    </span>
  }
  if (verdict.mate) {
    const { label, tone } = MATE_LABEL[verdict.mate]
    return <span className={'eval dev-chip ' + tone} title={verdictText(verdict)}>{verdict.mistake ? 'Mistake · ' : ''}{label}</span>
  }
  const loss = verdict.loss ?? 0
  const tone = verdict.mistake ? 'q-bad' : loss >= 40 ? 'q-dubious' : 'q-best'
  const label = verdict.mistake ? 'Mistake' : loss ? 'OK' : 'Best'
  return (
    <span className={'eval dev-chip ' + tone} title={verdictText(verdict)}>
      {label}{loss ? ' −' + pawns(loss) : ''}
    </span>
  )
}

const day = (row: CheckedGame) => row.time == null ? 'Date unknown' : row.date.slice(0, 10)

function dates(visits: readonly ReplyVisit[]) {
  const newest = day(visits[0].row)
  const oldest = day(visits[visits.length - 1].row)
  return newest === oldest ? newest : oldest + ' – ' + newest
}

/** The moves that led to the position, from one game. */
const lineTo = (visit: ReplyVisit) => shortLineText(visit.row.result.moves.slice(0, visit.reply.ply))
const visitId = (visit: ReplyVisit) => (visit.row.sourceId ?? 'game ' + visit.row.number) + ':' + visit.reply.ply

function noteText(note: Note): string {
  switch (note.kind) {
    case 'transposes': return 'It leads to a position already in this repertoire.'
    case 'second-choice': return 'Added as another choice besides ' + note.existing.join(', ') + '.'
    case 'chapters': return `Study uses only some chapters here; “${note.title}” is added to them.`
    case 'depth': return `Study stops at move ${note.maxMove} here. Raise that limit to be asked this move.`
    case 'reduced': return 'This is a reduced copy: the move is added to it and its full source. Your Reduce switches are kept.'
    case 'linked': return 'Updating this copy from Reduce later replaces it without this move.'
  }
}

interface MoveHere {
  uci: string
  san: string
  moveNo: number
  count: number
  verdict: MoveVerdict
}

/** Your moves in a position, most games first, each with Stockfish's verdict. */
function movesAt(visits: readonly ReplyVisit[], judge: (reply: ReplyMove) => MoveVerdict): MoveHere[] {
  const moves = new Map<string, MoveHere>()
  for (const { reply } of visits) {
    const move = moves.get(reply.uci)
    if (move) move.count++
    else moves.set(reply.uci, { uci: reply.uci, san: reply.san, moveNo: reply.moveNo, count: 1, verdict: judge(reply) })
  }
  return [...moves.values()].sort((a, b) => b.count - a.count)
}

type Entry = { before: PNode; played: PlayedMove }

/** Where your opponent left your repertoire on the way to these visits, most games first. */
function deviationsOf(visits: readonly ReplyVisit[]): Counted<Entry>[] {
  const entries = new Map<string, Counted<Entry>>()
  for (const { deviation } of visits) {
    const key = deviation.before.key + '|' + deviation.played.san
    const entry = entries.get(key)
    if (entry) entry.count++
    else entries.set(key, { value: { before: deviation.before, played: deviation.played }, count: 1 })
  }
  return [...entries.values()].sort((a, b) => b.count - a.count)
}

export function OpponentDeviations({ rows, color, window, settings, loading, partial, notices, parts, onAdded, label }: Props) {
  const engine = useAnalysis()
  const version = engine.getVersion()
  const scoring = useScoreDepth()
  const groups = useMemo(() => groupDeviations(rows), [rows])
  const counts = useMemo(() => scanCounts(rows), [rows])
  const positions = useMemo(() => replyPositions(groups, window), [groups, window])
  // The position on screen, and its place in the list for when it has gone (a response was
  // added there): the next one takes its place instead of jumping back to the first.
  const [chosen, setChosen] = useState<{ key: string; at: number }>()
  // A game opened from the list: its move alone on the board.
  const [pinned, setPinned] = useState<string>()
  const [paused, setPaused] = useState(false)
  // A move you play on the board that no game of yours played there: Stockfish checks it.
  const [trying, setTrying] = useState<{ key: string; uci: string } | null>(null)
  const plan = useMemo(() => evaluationPlan(groups, window, chosen?.key, scoring.depth),
    [groups, window, chosen?.key, scoring.depth])

  const { judge, ranked } = useMemo(() => {
    const judge = (reply: ReplyMove) => {
      const target = plan.targetOf(reply)
      return assessReply(reply, target, target && engine.get(target), color)
    }
    return { judge, ranked: rankMistakes(positions, judge) }
    // `version` changes whenever Stockfish reports.
  }, [plan, positions, color, engine, version])

  const found = ranked.findIndex((m) => m.position.key === chosen?.key)
  const index = found >= 0 ? found : Math.max(0, Math.min(chosen?.at ?? 0, ranked.length - 1))
  const current = ranked[index] as PositionMistakes | undefined
  const active = useRef<HTMLButtonElement>(null)
  // Keeps the selected row in view when the list scrolls, as in Last few encounters.
  useLayoutEffect(() => {
    const row = active.current
    const list = row?.parentElement
    if (!row || !list) return
    if (row.offsetTop < list.scrollTop || row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = row.offsetTop
  }, [current?.position.key])
  // The first position found stays on the board while scoring finds and reorders others.
  useEffect(() => {
    if (current && (current.position.key !== chosen?.key || index !== chosen.at)) setChosen({ key: current.position.key, at: index })
  }, [current, chosen, index])

  // Your moves on the board are judged like the moves from your games, at the same depth.
  const main = current && plan.targetOf(current.position.visits[0].reply)
  const trialOf = (uci: string): Target | undefined => main && { fen: main.fen, moves: [uci], depth: scoring.depth }
  function verdictOf(uci: string): MoveVerdict {
    const reply = { ...current!.position.visits[0].reply, uci }
    if (main?.moves.includes(uci)) return judge(reply)
    const target = trialOf(uci)
    return assessReply(reply, target, target && engine.get(target), color)
  }
  const trial = trying && trying.key === current?.position.key && !main?.moves.includes(trying.uci)
    ? trialOf(trying.uci) : undefined

  // Stockfish scores every position in the window, a few at a time, until you stop it. A move
  // you play goes first, also while scoring is stopped.
  const left = engine.enabled ? plan.targets.filter((t) => !done(engine, t)) : plan.targets
  const running = engine.enabled && !paused && left.length > 0 && engine.status !== 'failed'
  const checking = engine.enabled && trial && !done(engine, trial) ? [trial] : []
  const work = [...checking, ...(running ? left.slice(0, AHEAD) : [])]
  const focusKey = work.map(targetKey).join('\n')
  const latest = useRef(work)
  latest.current = work
  useEffect(() => {
    engine.focus(latest.current)
  }, [engine, focusKey])
  useEffect(() => () => engine.focus([]), [engine])

  const mistakes = ranked.reduce((n, m) => n + m.mistakes.length, 0)
  const mistakeGames = new Set(ranked.flatMap((m) => m.mistakes.map((v) => v.row.sourceId ?? 'game ' + v.row.number))).size
  const status = (
    <ScoreStatus total={plan.targets.length} left={left.length} paused={paused} depth={scoring.depth}
      onDepth={scoring.onChange} onPause={() => setPaused(true)} onResume={() => setPaused(false)} />
  )

  function select(next: number) {
    const target = ranked[next]
    if (!target) return
    setChosen({ key: target.position.key, at: next })
    setPinned(undefined)
    setTrying(null)
  }

  const summary = (
    <div className="card study-panel game-summary-card deviation-summary">
      {label && <div className="game-summary"><strong>{label}</strong></div>}
      <p role="status" className="game-counts">
        {loading && <strong>{loading.startsWith('Loading') ? loading : 'Loading ' + loading}… </strong>}
        Opponent left prep first in {counts.opponent} of {plural(counts.games, 'game')}
      </p>
      {mistakes > 0 && <p>{plural(mistakes, 'mistake')} in {plural(mistakeGames, 'game')}</p>}
    </div>
  )

  let board: ReactNode
  let games: ReactNode = null
  if (!current) {
    const empty = !counts.opponent ? loading ? 'Looking for opponent deviations…' : 'No games where your opponent left prep first.'
      : !plan.targets.length ? 'No moves of yours to check.'
      : !engine.enabled ? null
      : left.length ? 'No mistakes found so far.'
      : `No mistakes in ${plural(plan.targets.length, 'position')}.`
    board = (
      <StartingBoard color={color} settings={settings} notices={notices} actions={plan.targets.length > 0 && status}>
        {empty}
      </StartingBoard>
    )
  } else {
    const pin = current.position.visits.find((v) => visitId(v) === pinned)
    board = (
      <MistakeBoard item={current} index={index} total={ranked.length} color={color}
        settings={settings} judge={judge} pinned={pin} onPin={(v) => setPinned(v && visitId(v))} parts={parts} onAdded={onAdded}
        verdictOf={verdictOf} onTry={(uci) => {
          const key = current.position.key
          setTrying((was) => uci === null ? null : was?.key === key && was.uci === uci ? was : { key, uci })
        }}
        notices={notices} onSelect={select} ranking={(slot) => (
        <section className="card position-ranking">
          {/* BoardEngine puts the Evaluation here on wide layouts. */}
          <div className="engine-slot" ref={slot} />
          <div className="game-summary">
            <h2>Mistakes</h2>
            {loading ? <span className="live-label small">In progress</span> : partial
              ? <span className="partial-label small" title={partial}>Partial</span>
              : <span className="muted small">Most mistakes first</span>}
          </div>
          <div className="game-rows departure-groups" role="group" aria-label="Ranked positions"
            aria-description="Use the arrow keys to select a position, or Home and End to jump to the first or last.">
            {ranked.map(({ position, mistakes }, i) => (
              <button key={position.key} type="button" className="game-row" aria-pressed={i === index}
                ref={i === index ? active : null} tabIndex={i === index ? 0 : -1} onClick={() => select(i)}
                onKeyDown={(e) => {
                  const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key]
                  const jump = e.key === 'Home' ? 0 : e.key === 'End' ? ranked.length - 1 : step === undefined ? null : i + step
                  if (jump === null || !ranked[jump]) return
                  e.preventDefault()
                  select(jump)
                  requestAnimationFrame(() => active.current?.focus())
                }}>
                <span className="muted">{i + 1}.</span>
                <span>
                  <span className="position-label">{lineTo(mistakes[0])}</span>
                  <span className="position-dates muted small"><span>Last mistake · </span><span>{day(mistakes[0].row)}</span></span>
                </span>
                <strong>{mistakes.length} of {position.visits.length}</strong>
              </button>
            ))}
          </div>
          {status}
          <p className="muted small mistake-rule">
            Your next {plural(window, 'move')} after each opponent deviation.{' '}
            <Tip label="What counts as a mistake">
              More than {pawns(MISTAKE_CP).replace(/\.00$/, '')} pawn worse than Stockfish’s best move, or a missed or allowed forced mate.
            </Tip>
          </p>
        </section>
      )} />
    )
    games = (
      <GameList visits={current.position.visits} color={color} judge={judge} pinned={pin}
        onPin={(v) => setPinned(visitId(v))} />
    )
  }

  // Saved games fill the stage like the other modes: the board, then the summary and the games.
  // In a PGN search, the search's own summary is beside these.
  if (label) {
    return (
      <div className="study-panel game-results deviation-results">
        <div className="analysis-panel">{board}</div>
        {summary}
        {games}
      </div>
    )
  }
  return (
    <>
      {board}
      {summary}
      {games}
    </>
  )
}

function MistakeBoard({ item, index, total, color, settings, judge, pinned, onPin, parts, onAdded, verdictOf, onTry, notices, onSelect, ranking }: {
  item: PositionMistakes
  index: number
  total: number
  color: Color
  settings?: PracticeSettings
  judge(reply: ReplyMove): MoveVerdict
  pinned?: ReplyVisit
  onPin(visit: ReplyVisit | undefined): void
  parts: BookPart[]
  onAdded(message: string): void
  /** Stockfish's verdict on a move (UCI) played here. */
  verdictOf(uci: string): MoveVerdict
  /** A move you played that waits for Stockfish, or null. */
  onTry(uci: string | null): void
  notices?: ReactNode
  onSelect(index: number): void
  /** The list of positions, with a place at its top for the Evaluation on wide layouts. */
  ranking(slot: (element: HTMLDivElement | null) => void): ReactNode
}) {
  const [arrowsOn, setArrowsOn] = useState(true)
  const [keyboardOpen, setKeyboardOpen] = useState(false)
  const [slot, setSlot] = useState<HTMLDivElement | null>(null)
  const { position, mistakes } = item
  const visits = position.visits
  const shown = pinned ?? visits[0]
  const fen = shown.reply.fen
  const before = shown.row.result.moves[shown.reply.ply - 1]
  const moves = movesAt(visits, judge)
  const scored = moves.map((m) => m.verdict).find((v) => v.status === 'scored')
  const best = scored?.status === 'scored' ? scored.best : null
  const arrows: BoardArrow[] = []
  if (arrowsOn) {
    for (const m of pinned ? moves.filter((m) => m.uci === pinned.reply.uci) : moves) {
      if (m.uci === best?.uci) continue
      arrows.push({ key: 'p' + m.uci, from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), tone: m.verdict.mistake ? 'mistake' : 'played' })
    }
    if (best) arrows.push({ key: 'e' + best.uci, from: best.uci.slice(0, 2), to: best.uci.slice(2, 4), tone: 'engine' })
  }
  const last = index === total - 1
  const first = visits.filter((v) => v.nth === 1)
  const sound = () => {
    if (settings?.sound !== false) unlockAudio(settings?.soundSet)
  }

  function showGames() {
    const heading = document.querySelector<HTMLElement>('.deviation-games h2')
    heading?.focus()
    heading?.scrollIntoView({ block: 'start' })
  }

  return (
    <section className="departure-board deviation-board" aria-label="Your mistakes after opponent deviations">
      <div className="position-nav">
        <button className="btn" aria-label="Previous position" aria-disabled={index <= 0} onClick={() => onSelect(index - 1)}>
          ← Prev
        </button>
        <strong aria-live="polite">Position {index + 1} of {total}</strong>
        <NextButton positionKey={position.key} className={last ? 'btn' : 'btn primary'} aria-label="Next position"
          aria-disabled={last} onClick={last ? undefined : () => onSelect(index + 1)}>
          Next →
        </NextButton>
      </div>
      <TryMove key={position.key + '|' + (pinned ? visitId(pinned) : '')} fen={fen} color={color} settings={settings}
        before={before && { from: before.from, to: before.to }} verdictOf={verdictOf} onTry={onTry}>
        {({ board, fen: boardFen, busy, done, feedback, play, replay }) => (
          <>
            <div className="position-diagram" onPointerDownCapture={sound} onKeyDownCapture={sound}>
              <EvalFrame area="analysis" fen={boardFen} orientation={color}>
                <div role="group" className="analysis-board" aria-label={`Position ${index + 1}, ${sideName(color)} to move · ${lineTo(shown)}`}>
                  {board}
                  {!busy && arrows.length > 0 && (
                    <svg className="analysis-arrows" viewBox="0 0 800 800" aria-hidden="true">
                      {arrows.map((a) => <Arrow key={a.key} a={a} orientation={color} />)}
                    </svg>
                  )}
                </div>
              </EvalFrame>
              <BoardEngine area="analysis" fen={boardFen} slot={slot} />
            </div>
            <section className="card study-panel departure-info deviation-info">
              <div className="position-tools">
                <div className="game-summary">
                  <button className="link" onClick={showGames}>
                    {plural(mistakes.length, 'mistake')} in {plural(visits.length, 'game')} ↓
                  </button>
                </div>
                {!busy && (
                  <button className="link arrow-switch" aria-pressed={arrowsOn} onClick={() => setArrowsOn(!arrowsOn)}>
                    <span aria-hidden="true">↗</span> Arrows
                  </button>
                )}
              </div>
              <div className="analysis-feedback" aria-live="polite">{feedback}</div>
              {done ? (
                <button className="btn" onClick={replay}>Play again</button>
              ) : (
                <MoveEntry entry={{ open: keyboardOpen, setOpen: setKeyboardOpen }} fen={fen} busy={busy} onPlay={(move) => {
                  sound()
                  play(move)
                }} />
              )}
              {pinned ? (
                <PinnedGame visit={pinned} verdict={judge(pinned.reply)} onClose={() => onPin(undefined)} />
              ) : (
                <>
                  <p className="muted">{lineTo(visits[0])} · {dates(visits)}</p>
                  <div className="departure-moves">
                    <span>You played</span>
                    {moves.map((m) => (
                      <strong key={m.uci} className="dev-reply">
                        {moveText({ san: m.san, color, moveNo: m.moveNo })} <span className="muted">×{m.count}</span>{' '}
                        <VerdictChip verdict={m.verdict} />
                      </strong>
                    ))}
                  </div>
                </>
              )}
              {best && (
                <div className="departure-moves prepared">
                  <span>Stockfish</span>
                  <strong className="engine-move">{moveText({ san: best.san, color, moveNo: shown.reply.moveNo })}</strong>
                </div>
              )}
              <div className="departure-moves">
                <span>Deviation</span>
                {deviationsOf(pinned ? [pinned] : visits).map(({ value, count }) => (
                  <div key={value.before.key + value.played.san} className="dev-left">
                    <strong>{moveText(value.played)}</strong>
                    {!pinned && visits.length > 1 && <span className="muted"> ×{count}</span>}
                    <span className="muted"> instead of {preparedReplies(value.before).map((m) => moveText(m)).join(', ')}</span>
                  </div>
                ))}
              </div>
              {first.length > 0 && (
                <AddResponse key={position.key} fen={position.fen} entries={deviationsOf(first)} color={color} best={best} moves={moves}
                  parts={parts} onAdded={onAdded} />
              )}
            </section>
          </>
        )}
      </TryMove>
      {notices && <div className="board-notices">{notices}</div>}
      {ranking(setSlot)}
    </section>
  )
}

/** A mistake stays on the board this long before it is taken back, as in Last few encounters. */
const TAKE_BACK_MS = 600

interface Turn {
  board: ReactNode
  /** The position for the Evaluation: after your move once it stands. */
  fen: string
  /** Your move is on the board: being checked, about to be taken back, or standing. */
  busy: boolean
  /** Your move stands: it was good. */
  done: boolean
  feedback: ReactNode
  play(move: Move): void
  replay(): void
}

/**
 * Your move in the position, judged like the moves from your games: a good move (not a mistake)
 * stays on the board, a mistake is shown and taken back. A move no game played here is checked
 * by Stockfish first.
 */
function TryMove({ fen, color, settings, before, verdictOf, onTry, children }: {
  fen: string
  color: Color
  settings?: PracticeSettings
  /** The move that led here. */
  before?: { from: string; to: string }
  verdictOf(uci: string): MoveVerdict
  onTry(uci: string | null): void
  children(turn: Turn): ReactNode
}) {
  const engine = useAnalysis()
  const [tried, setTried] = useState<Move | null>(null)
  // The last move taken back, with its verdict.
  const [missed, setMissed] = useState<{ move: Move; verdict: MoveVerdict } | null>(null)
  const verdict = tried ? verdictOf(tried.lan) : null
  const stopped = !engine.enabled || engine.status === 'failed'
  const good = verdict?.status === 'scored' && !verdict.mistake
  const wrong = !!verdict && !good && (verdict.status !== 'pending' || stopped)
  const waiting = !!tried && !good && !wrong
  const report = useEffectEvent((uci: string | null) => onTry(uci))
  useEffect(() => {
    report(waiting ? tried.lan : null)
  }, [waiting, tried])
  const latest = useRef(verdict)
  latest.current = verdict
  useEffect(() => {
    if (!wrong || !tried) return
    const timer = setTimeout(() => {
      setMissed({ move: tried, verdict: latest.current! })
      setTried(null)
    }, TAKE_BACK_MS)
    return () => clearTimeout(timer)
  }, [wrong, tried])

  function play(move: Move) {
    if (tried) return
    const known = verdictOf(move.lan)
    if (settings?.sound !== false) void playMove(move.san, settings?.soundSet, known.status === 'scored' && known.mistake, settings?.volume)
    setMissed(null)
    setTried(move)
  }

  const moveNo = Number(fen.split(' ')[5]) || 1
  const text = (move: Move) => moveText({ san: move.san, color: move.color, moveNo })
  const why = (move: Move, v: MoveVerdict) => v.status === 'scored' ? <>{text(move)} <VerdictChip verdict={v} /></>
    : v.status === 'unavailable' ? `Stockfish couldn’t score ${text(move)}.`
    : engine.status === 'failed' ? 'Stockfish couldn’t start.'
    : `Turn on Stockfish to check ${text(move)}.`
  let feedback: ReactNode
  if (tried && verdict?.status === 'scored' && !verdict.mistake) {
    feedback = verdict.loss === 0 ? <h2 className="learned-text">Best move · {text(tried)}</h2> : (
      <>
        <h2 className="learned-text">Good move · {text(tried)}</h2>
        <p><VerdictChip verdict={verdict} /></p>
      </>
    )
  } else if (tried && verdict && wrong) {
    feedback = <><h2>{text(tried)}</h2><p>{verdict.status === 'scored' ? <VerdictChip verdict={verdict} /> : why(tried, verdict)}</p></>
  } else if (tried) {
    feedback = <h2>Checking {text(tried)}…</h2>
  } else if (missed) {
    feedback = <><h2>Try again</h2><p>{why(missed.move, missed.verdict)}</p></>
  } else {
    feedback = <h2>{sideName(color)} to move</h2>
  }

  const board = (
    <TrainingBoard color={color} fen={tried ? tried.after : fen} last={tried ? { from: tried.from, to: tried.to } : before}
      mark={tried && good ? { sq: tried.to, tone: 'right' } : tried && wrong ? { sq: tried.to, tone: 'wrong' } : undefined}
      coordinates={settings?.coordinates} showLegalMoves={settings?.showLegalMoves} highlightLastMove={settings?.highlightLastMove}
      enabled={!tried} onPlay={play} />
  )
  return children({
    board,
    fen: tried && good ? tried.after : fen,
    busy: !!tried,
    done: !!tried && good,
    feedback,
    play,
    replay: () => {
      setTried(null)
      setMissed(null)
    },
  })
}

/** A game opened from the list: from your opponent's deviation to your move. */
function PinnedGame({ visit, verdict, onClose }: { visit: ReplyVisit; verdict: MoveVerdict; onClose(): void }) {
  const link = gameLink(visit.row.sourceId)
  const moves = visit.row.result.moves.slice(visit.deviation.ply, visit.reply.ply + 1)
  return (
    <section className="selected-game">
      <div className="game-summary">
        <button className="link" onClick={onClose}>← All games</button>
        <span className="muted">{gameLabel(visit.row)}</span>
      </div>
      <p className="dev-context" aria-label="Moves from your opponent’s deviation to your move">
        {moves.map((move, i) => {
          const text = moveText(move, i === 0 || move.color === 'w')
          const ply = visit.deviation.ply + i
          if (i === 0) return <span key={ply} className="ctx-deviation" title="Your opponent left your repertoire">{text}</span>
          if (ply === visit.reply.ply) {
            return <span key={ply} className={verdict.mistake ? 'ctx-mistake' : 'ctx-move'}>{text} <VerdictChip verdict={verdict} /></span>
          }
          return <span key={ply}>{text}</span>
        })}
      </p>
      {link && <a className="link" href={link.href} target="_blank" rel="noopener noreferrer">Open on {link.site} ↗</a>}
    </section>
  )
}

/** The games that reached the position on screen, like Recent encounters. */
function GameList({ visits, color, judge, pinned, onPin }: {
  visits: readonly ReplyVisit[]
  color: Color
  judge(reply: ReplyMove): MoveVerdict
  pinned?: ReplyVisit
  onPin(visit: ReplyVisit): void
}) {
  return (
    <section className="card checked-games deviation-games">
      <div className="game-summary">
        <h2 tabIndex={-1}>Games ({visits.length})</h2>
        <span className="muted small">Newest first</span>
      </div>
      <div className="game-rows" role="group" aria-label="Games at this position">
        {visits.map((v) => (
          <button key={visitId(v)} type="button" className="game-row" aria-pressed={v === pinned} onClick={() => onPin(v)}>
            <span>{gameLabel(v.row)}</span>
            <strong>{moveText({ san: v.reply.san, color, moveNo: v.reply.moveNo })} <VerdictChip verdict={judge(v.reply)} /> →</strong>
          </button>
        ))}
      </div>
    </section>
  )
}

/** Stockfish's progress through the positions to score, with its depth. */
function ScoreStatus({ total, left, paused, depth, onDepth, onPause, onResume }: {
  total: number; left: number; paused: boolean; depth: number
  onDepth(depth: number): void; onPause(): void; onResume(): void
}) {
  const engine = useAnalysis()
  const depthId = useId()
  const scored = total - left
  const phase = !engine.enabled ? null
    : engine.status === 'failed' ? 'Stockfish couldn’t start.'
    : !left ? 'All scored'
    : paused ? 'Stopped'
    : engine.status === 'loading' ? 'Loading Stockfish…'
    : 'Scoring…'
  return (
    <div className="engine-bar deviation-engine">
      {phase && <span role="status">{phase}</span>}
      {engine.enabled && (
        <span className="score-progress muted small">
          <progress value={scored} max={total} aria-label="Positions scored" /> {scored} / {total}
        </span>
      )}
      {!engine.enabled ? (
        <button className="btn primary" onClick={() => engine.setEnabled(true)}>Turn on Stockfish</button>
      ) : engine.status === 'failed' ? (
        <button className="btn" onClick={() => engine.retry()}>Retry</button>
      ) : left > 0 && (
        paused ? <button className="btn" onClick={onResume}>Resume</button> : <button className="btn" onClick={onPause}>Stop</button>
      )}
      <label htmlFor={depthId} className="small">
        Depth{' '}
        <select id={depthId} value={depth} onChange={(e) => onDepth(Number(e.target.value))}>
          {SCORE_DEPTHS.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
      </label>
    </div>
  )
}

function AddResponse({ fen, entries, color, best, moves, parts, onAdded }: {
  /** The position right after the deviation. */
  fen: string
  entries: Counted<Entry>[]
  color: Color
  best: { uci: string; san: string } | null
  /** Your moves here; those graded as mistakes are labelled and not the first choice. */
  moves: MoveHere[]
  parts: BookPart[]
  onAdded(message: string): void
}) {
  const formId = useId()
  const [entryIndex, setEntryIndex] = useState(0)
  const entry = entries[entryIndex]?.value ?? entries[0].value
  const live = useMemo(() => parts.map((p) => new Set(getLive(p.rep).order.map((x) => x.key))), [parts])
  const targets = parts.filter((_, i) => live[i].has(entry.before.key))
  const [partIndex, setPartIndex] = useState(0)
  const part = targets[partIndex] ?? targets[0]
  const choices = [
    ...moves.map((m) => ({ san: m.san, label: m.verdict.mistake ? 'Your move · mistake' : 'Your move', mistake: m.verdict.mistake })),
    ...(best && !moves.some((m) => m.uci === best.uci) ? [{ san: best.san, label: 'Stockfish', mistake: false }] : []),
  ]
  const [pick, setPick] = useState((choices.find((c) => !c.mistake) ?? choices[0])?.san ?? '')
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null)

  function response(): string | null {
    if (pick !== '') return pick
    try {
      const text = typed.trim()
      if (!text || text === '--') return null
      return new Chess(fen).move(text).san
    } catch {
      return null
    }
  }

  async function add() {
    const move = response()
    if (!move) {
      setMessage({ error: true, text: 'Enter a legal move for this position.' })
      return
    }
    if (!part) return
    setBusy(true)
    setMessage(null)
    let plan: AdditionPlan
    try {
      const result = await planAddition(store(), part.slot, { before: entry.before.key, deviation: entry.played.san, response: move })
      if (result.kind !== 'plan') {
        setMessage({ error: result.kind === 'error', text: result.message })
        return
      }
      plan = result.plan
      const ok = await ask({
        title: 'Add this move to ' + part.name + '?',
        body: (
          <>
            <p>Adds a new chapter at the end. Existing chapters, progress and settings are kept.</p>
            <p>New moves: <strong>{plan.added}</strong></p>
            <p className="muted small">Full line: {plan.line}</p>
            {plan.notes.map((note) => <p key={note.kind} className="small">{noteText(note)}</p>)}
          </>
        ),
        choices: [{ id: 'cancel', label: 'Cancel', kind: 'ghost' }, { id: 'add', label: 'Add move', kind: 'primary' }],
      })
      if (ok !== 'add') {
        setMessage({ error: false, text: 'Nothing was changed.' })
        return
      }
      await applyAddition(store(), plan)
      onAdded(`Added ${plan.added} to ${part.name}.`)
    } catch (err) {
      const text = err instanceof AdditionError || err instanceof StaleDataError ? err.message
        : 'Couldn’t save the move. Nothing was changed.' + (err instanceof Error && err.message ? ' (' + err.message + ')' : '')
      setMessage({ error: true, text })
    } finally {
      setBusy(false)
    }
  }

  return (
    <details className="add-response">
      <summary id={formId + '-title'}>Add a response</summary>
      {!targets.length ? (
        <p className="muted small">No selected repertoire reaches this position.</p>
      ) : (
        <form aria-labelledby={formId + '-title'} onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}>
          {entries.length > 1 && (
            <label className="training-option small">
              After
              <select value={entryIndex} disabled={busy} onChange={(e) => {
                setEntryIndex(Number(e.target.value))
                setPartIndex(0)
              }}>
                {entries.map(({ value }, i) => (
                  <option key={i} value={i}>{moveText(value.played)}</option>
                ))}
              </select>
            </label>
          )}
          <fieldset className="dev-choices" disabled={busy}>
            <legend className="small muted">Your move after {moveText(entry.played)}</legend>
            {choices.map((c) => (
              <label key={c.san} className="check">
                <input type="radio" name={formId} checked={pick === c.san} onChange={() => setPick(c.san)} />
                {c.san} <span className="muted small">{c.label}</span>
              </label>
            ))}
            <label className="check">
              <input type="radio" name={formId} checked={pick === ''} onChange={() => setPick('')} />
              Another move
            </label>
            {pick === '' && (
              <input className="dev-move-input" aria-label={'Move for ' + sideName(color)} placeholder="Type a move"
                autoComplete="off" autoCapitalize="off" spellCheck={false} value={typed}
                onChange={(e) => setTyped(e.target.value)} />
            )}
          </fieldset>
          {targets.length > 1 ? (
            <label className="training-option small">
              Repertoire
              <select value={partIndex} disabled={busy} onChange={(e) => setPartIndex(Number(e.target.value))}>
                {targets.map((p, i) => <option key={p.slot.id ?? 'legacy'} value={i}>{p.name}</option>)}
              </select>
            </label>
          ) : <p className="small muted">Repertoire: {part.name}</p>}
          <button className="btn" disabled={busy}>{busy ? 'Checking…' : 'Add to repertoire…'}</button>
        </form>
      )}
      {message && <p className={message.error ? 'error' : 'muted'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    </details>
  )
}
