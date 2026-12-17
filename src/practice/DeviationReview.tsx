// Review: positions where your opponent left your repertoire first, and how your next few
// moves went. Viewing and scoring never change a repertoire. Adding a response is a
// separate, confirmed step (see addResponse.ts).

import { Chess } from 'chess.js'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { DEPTHS, useAnalysis, type Target } from '../engine/analysis'
import { formatScore } from '../engine/score'
import type { Color } from '../pgn/types'
import { getLive, type Repertoire } from '../repertoire'
import { StaleDataError } from '../storage/kv'
import { store, type PracticeSettings, type Slot } from '../storage/slots'
import { Board, type BoardArrow } from '../ui/Board'
import { ask } from '../ui/dialogs'
import { EngineArea, EvalFrame } from '../ui/Evaluation'
import { lineText, moveText, plural, shortLineText, sideName } from '../ui/format'
import { NextButton } from '../ui/NextButton'
import { AdditionError, applyAddition, planAddition, type AdditionPlan, type Note } from './addResponse'
import type { CheckedGame } from './gameCheck'
import { providers } from './gameSources'
import {
  assessReply,
  countStatuses,
  deviationRows,
  episodeVerdict,
  evaluationPlan,
  gameLink,
  gameStatus,
  groupDeviations,
  groupMistakes,
  MISTAKE_CP,
  preparedReplies,
  scanCounts,
  type DeviationGroup,
  type EpisodeVerdict,
  type GameStatus,
  type GroupCounts,
  type GroupMistakes,
  type MateChange,
  type MistakeGame,
  type MistakeItem,
  type MoveVerdict,
  type OpponentDeviation,
  type ReplyMove,
} from './opponentDeviations'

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
  /** Warnings and errors, shown below the board and above the positions. */
  notices?: React.ReactNode
  /** The selected repertoires, each on its own, for adding a response. */
  parts: BookPart[]
  /** After a response was saved. The rows shown were checked before it. */
  onAdded(message: string): void
}

/** Positions scored per press of "Score". Each takes two searches. */
export const SCORE_BATCH = 40
/** The selected position's own games are scored while it is on screen, up to this many positions. */
const VIEW_LIMIT = 24
const GAME_LIMIT = 12

const done = (engine: ReturnType<typeof useAnalysis>, t: Target) => {
  const a = engine.get(t)
  return !!a && a.movesDone && a.bestDone
}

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

function opponentOf(row: CheckedGame, color: Color) {
  return (color === 'w' ? row.black : row.white) || 'Unknown opponent'
}

const day = (row: CheckedGame) => row.time == null ? 'Date unknown' : row.date.slice(0, 10)

function stopText(v: EpisodeVerdict) {
  if (v.stop === 'window' || !v.replies.length) return ''
  const checked = plural(v.replies.length, 'move')
  return v.stop === 'next' ? ` · a later deviation takes over after ${checked}` : ` · game ended after ${checked}`
}

const STATUS_TEXT: Record<Exclude<GameStatus, 'mistake'>, string> = {
  clean: 'No mistake', pending: 'Not scored yet', unscored: 'No usable score', none: 'No moves to check',
}

/** A ranked position's state. Unscored moves are neither good nor bad, so they are named. */
function rowStatus(stat: GroupCounts, mine: GroupMistakes): string {
  if (mine.moves) return plural(mine.moves, 'mistake') + (stat.pending ? ' · not all scored' : '')
  if (stat.pending) return stat.clean || stat.unscored ? 'Partly scored' : 'Not scored yet'
  if (stat.unscored) return stat.clean ? 'No mistakes · some without a score' : 'No usable score'
  return stat.clean ? 'No mistakes' : 'No moves to check'
}

const ORDINAL = ['first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth']

function nthText(nth: number) {
  return `your ${ORDINAL[nth - 1] ?? nth + 'th'} move after the deviation`
}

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

export function OpponentDeviations({ rows, color, window, settings, loading, partial, notices, parts, onAdded }: Props) {
  const engine = useAnalysis()
  const version = engine.getVersion()
  const groups = useMemo(() => groupDeviations(rows), [rows])
  const counts = useMemo(() => scanCounts(rows), [rows])
  // The position on screen, and its place in the list for when it has gone (a response was
  // added there): the next one takes its place instead of jumping back to the first.
  const [chosen, setChosen] = useState<{ key: string; at: number }>()
  const [onlyMistakes, setOnlyMistakes] = useState(false)
  const [run, setRun] = useState<Target[] | null>(null)
  const plan = useMemo(() => evaluationPlan(groups, window, chosen?.key), [groups, window, chosen])

  const verdicts = useMemo(() => {
    const judge = (reply: ReplyMove) => {
      const target = plan.targetOf(reply)
      return assessReply(reply, target, target && engine.get(target), color)
    }
    const episodes = new Map<OpponentDeviation, EpisodeVerdict>()
    const stats = new Map<DeviationGroup, GroupCounts>()
    for (const group of groups) {
      const list = group.episodes.map(({ deviation }) => {
        const v = episodeVerdict(deviation, window, judge)
        episodes.set(deviation, v)
        return v
      })
      stats.set(group, countStatuses(list))
    }
    const mistakes = new Map<DeviationGroup, GroupMistakes>()
    for (const group of groups) mistakes.set(group, groupMistakes(group, episodes))
    // A game counts once, with its most serious result across its deviations.
    const games: GroupCounts = { mistake: 0, clean: 0, pending: 0, unscored: 0, none: 0 }
    for (const row of deviationRows(rows)) games[gameStatus(row.deviation.episodes.map((d) => episodes.get(d)!))]++
    return { episodes, stats, mistakes, games, judge }
    // `version` changes whenever Stockfish reports.
  }, [rows, groups, plan, window, color, engine, version])

  // With "Only with mistakes", the view is about your graded mistakes: positions with one,
  // and in them only your mistakes, not your other replies.
  const visible = onlyMistakes ? groups.filter((g) => verdicts.mistakes.get(g)!.items.length > 0) : groups
  const found = visible.findIndex((g) => g.key === chosen?.key)
  const index = found >= 0 ? found : Math.max(0, Math.min(chosen?.at ?? 0, visible.length - 1))
  const group = visible[index] as DeviationGroup | undefined
  const totals = verdicts.games

  // What Stockfish works on: the position on screen, then a batch you asked for.
  const viewing = useMemo(() => {
    if (!group) return []
    const seen = new Set<string>()
    const list: Target[] = []
    for (const { deviation } of group.episodes) {
      for (const reply of deviation.replies.slice(0, window)) {
        const target = plan.targetOf(reply)
        if (target && !seen.has(target.fen)) {
          seen.add(target.fen)
          list.push(target)
        }
      }
    }
    return list.slice(0, VIEW_LIMIT)
  }, [group, plan, window])
  const pending = engine.enabled ? [...new Set([...viewing, ...(run ?? [])])].filter((t) => !done(engine, t)) : []
  const focusKey = pending.map((t) => t.fen + '|' + t.moves.join(',')).join('\n') + '|' + engine.depth
  const latest = useRef(pending)
  latest.current = pending
  useEffect(() => {
    engine.focus(latest.current)
  }, [engine, focusKey])
  useEffect(() => () => engine.focus([]), [engine])
  const runLeft = run ? run.filter((t) => !done(engine, t)).length : 0
  const unscored = plan.targets.filter((t) => !done(engine, t)).length
  const running = !!run && runLeft > 0
  const scoreNext = () => setRun(plan.targets.filter((t) => !done(engine, t)).slice(0, SCORE_BATCH))

  function select(next: number) {
    const target = visible[next]
    if (target) setChosen({ key: target.key, at: next })
  }

  const summary = (
    <section className="card game-summary-card deviation-summary" aria-label="Opponent deviations summary">
      <div className="game-summary">
        <h2>Opponent deviations</h2>
        {loading ? <span className="live-label small">{loading}</span>
          : partial ? <span className="partial-label small" title={partial}>Partial</span> : null}
      </div>
      <p>
        <strong>{plural(counts.opponent, 'game')}</strong> where your opponent left your repertoire first
        {groups.length ? <> · {plural(counts.episodes, 'deviation')} at {plural(groups.length, 'position')}</> : null}
      </p>
      {counts.opponent > 0 && (
        <p>
          <strong>{plural(totals.mistake, 'game')}</strong> with a mistake
          {totals.pending ? <> · {totals.pending} not scored yet</> : null}
          {totals.unscored ? <> · {totals.unscored} without a usable score</> : null}
        </p>
      )}
      <p className="muted small">
        Checks your next {plural(window, 'move')} after each deviation against Stockfish. More than {pawns(MISTAKE_CP)} pawn
        worse is a mistake. Your opponent’s move is not scored.
      </p>
      <p className="muted small">
        Not counted: {plural(counts.own, 'game')} where you left your repertoire first, {counts.end} where your
        line had ended, {counts.covered} that stayed in it{counts.unrelated ? <>, {counts.unrelated} that never reached it</> : null}.
      </p>
      <EngineControls total={plan.targets.length} unscored={unscored} runLeft={runLeft} running={running}
        onScore={scoreNext} onStop={() => setRun(null)} />
    </section>
  )

  if (!groups.length) {
    return (
      <div className="deviation-view">
        {summary}
        <p className="muted" role="status">
          {loading ? 'Looking for opponent deviations…' : 'No games where your opponent left your repertoire first.'}
        </p>
        {notices}
      </div>
    )
  }

  // Board first: on a phone the position comes before the summary, details and list.
  return (
    <div className="deviation-view">
      <section className="departure-board deviation-board" aria-label="Opponent deviations">
        {group && (
          <>
            <div className="position-nav">
              <button className="btn" aria-label="Previous position" aria-disabled={index <= 0} onClick={() => select(index - 1)}>
                ← Prev
              </button>
              <strong aria-live="polite">Position {index + 1} of {visible.length}</strong>
              <NextButton positionKey={group.key} className={index === visible.length - 1 ? 'btn' : 'btn primary'}
                aria-label="Next position" aria-disabled={index === visible.length - 1}
                onClick={index === visible.length - 1 ? undefined : () => select(index + 1)}>
                Next →
              </NextButton>
            </div>
            <GroupDetail key={group.key} group={group} color={color} settings={settings} window={window}
              verdicts={verdicts.episodes} judge={verdicts.judge} stat={verdicts.stats.get(group)!}
              mistakes={onlyMistakes ? verdicts.mistakes.get(group)! : null} parts={parts} onAdded={onAdded}>
              {summary}
            </GroupDetail>
          </>
        )}
        {!group && summary}
        {notices && <div className="board-notices">{notices}</div>}
        <section className="card position-ranking">
          <div className="game-summary">
            <h2>Positions</h2>
            <label className="check small">
              <input type="checkbox" checked={onlyMistakes} onChange={(e) => setOnlyMistakes(e.target.checked)} />
              Only with mistakes
            </label>
          </div>
          <div className="game-rows departure-groups" role="group" aria-label="Deviation positions">
            {visible.map((g, i) => {
              const stat = verdicts.stats.get(g)!
              const mine = verdicts.mistakes.get(g)!
              return (
                <button key={g.key} type="button" className="game-row" aria-pressed={i === index}
                  tabIndex={i === index ? 0 : -1} onClick={() => select(i)}
                  onKeyDown={(e) => {
                    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[e.key]
                    const jump = e.key === 'Home' ? 0 : e.key === 'End' ? visible.length - 1 : step === undefined ? null : i + step
                    if (jump === null || !visible[jump]) return
                    e.preventDefault()
                    select(jump)
                    const list = e.currentTarget.parentElement
                    requestAnimationFrame(() => list?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus())
                  }}>
                  <span className="muted">{i + 1}.</span>
                  <span>
                    <span className="position-label">{shortLineText(g.paths[0].value)}</span>
                    <span className="position-dates muted small">{rowStatus(stat, mine)}</span>
                  </span>
                  <strong>{onlyMistakes ? `${mine.games} of ${plural(g.episodes.length, 'game')}` : plural(g.episodes.length, 'game')}</strong>
                </button>
              )
            })}
          </div>
          {onlyMistakes && (
            <MistakeProgress total={plan.targets.length} unscored={unscored} runLeft={runLeft} running={running}
              found={!!visible.length} onScore={scoreNext} onStop={() => setRun(null)} />
          )}
          <p className="muted small">Most games first.</p>
        </section>
      </section>
    </div>
  )
}

/**
 * With "Only with mistakes": how far the search for your mistakes got, and a way to score the
 * rest. Until every position is scored, more mistakes can appear.
 */
function MistakeProgress({ total, unscored, runLeft, running, found, onScore, onStop }: {
  total: number; unscored: number; runLeft: number; running: boolean; found: boolean; onScore(): void; onStop(): void
}) {
  const engine = useAnalysis()
  const scored = total - unscored
  const text = !total ? 'Nothing to score.'
    : !unscored ? `All ${plural(total, 'position')} scored${found ? '' : ': no mistakes'}.`
    : `${found ? 'Mistakes so far' : 'No mistakes found yet'}: ${scored} of ${plural(total, 'position')} scored. ` +
      'Unscored moves count as neither good nor bad, so more mistakes may appear.'
  return (
    <div className="mistake-progress small" data-complete={unscored ? undefined : ''}>
      <span role="status">{text}</span>
      {unscored > 0 && (
        !engine.enabled ? <button className="btn" onClick={() => engine.setEnabled(true)}>Turn on Stockfish</button>
          : engine.status === 'failed' ? <button className="btn" onClick={() => engine.retry()}>Retry</button>
          : running ? (
            <span className="mistake-run">
              <span className="muted">Scoring… {plural(runLeft, 'position')} left</span>
              <button className="btn" onClick={onStop}>Stop scoring</button>
            </span>
          )
          : <button className="btn primary" onClick={onScore}>Score {unscored > SCORE_BATCH ? 'next ' + SCORE_BATCH : 'the rest'}</button>
      )}
    </div>
  )
}

function EngineControls({ total, unscored, runLeft, running, onScore, onStop }: {
  total: number; unscored: number; runLeft: number; running: boolean; onScore(): void; onStop(): void
}) {
  const engine = useAnalysis()
  const depthId = useId()
  const status = !engine.enabled ? 'Stockfish is off.'
    : engine.status === 'failed' ? 'Stockfish couldn’t start in this browser.'
    : engine.status === 'loading' ? 'Loading Stockfish…'
    : running ? `Scoring… ${plural(runLeft, 'position')} left in this batch.`
    : !total ? 'Nothing to score.'
    : unscored ? `${total - unscored} of ${plural(total, 'position')} scored.`
    : `All ${plural(total, 'position')} scored.`
  return (
    <div className="engine-bar deviation-engine">
      <span role="status">{status}</span>
      {!engine.enabled ? (
        <button className="btn" onClick={() => engine.setEnabled(true)}>Turn on Stockfish</button>
      ) : engine.status === 'failed' ? (
        <button className="btn" onClick={() => engine.retry()}>Retry</button>
      ) : running ? (
        <button className="btn" onClick={onStop}>Stop</button>
      ) : unscored > 0 && (
        <button className="btn primary" onClick={onScore}>
          Score {unscored > SCORE_BATCH ? 'next ' + SCORE_BATCH : 'all'}
        </button>
      )}
      {engine.enabled && (
        <>
          <label htmlFor={depthId} className="small">
            Depth{' '}
            <select id={depthId} value={engine.depth} onChange={(e) => engine.setDepth(Number(e.target.value))}>
              {DEPTHS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          <button className="link small" onClick={() => engine.setEnabled(false)}>Turn off Stockfish</button>
        </>
      )}
    </div>
  )
}

function GroupDetail({ group, color, settings, window, verdicts, judge, stat, mistakes, parts, onAdded, children }: {
  group: DeviationGroup
  color: Color
  settings?: PracticeSettings
  window: number
  verdicts: Map<OpponentDeviation, EpisodeVerdict>
  judge(reply: ReplyMove): MoveVerdict
  stat: GroupCounts
  /** With "Only with mistakes": your mistakes here, shown instead of all your replies. */
  mistakes: GroupMistakes | null
  parts: BookPart[]
  onAdded(message: string): void
  /** The summary, placed after the board. */
  children: React.ReactNode
}) {
  const [allGames, setAllGames] = useState(false)
  // The mistake on the board, by key: scoring can add mistakes and reorder them meanwhile.
  const [pick, setPick] = useState<string>()
  const entry = group.entries[0].value
  const firstReplies = group.replies.map(({ value, count }) => {
    const reply = group.episodes.map(({ deviation: d }) => d.replies[0]).find((r) => r?.uci === value.uci)!
    return { ...value, count, moveNo: reply.moveNo, verdict: judge(reply) }
  })
  const scored = firstReplies.map((r) => r.verdict).find((v) => v.status === 'scored')
  const best = scored?.status === 'scored' ? scored.best : null
  const arrows: BoardArrow[] = firstReplies.map((r) => ({ key: 'p' + r.uci, from: r.uci.slice(0, 2), to: r.uci.slice(2, 4), tone: 'played' }))
  if (best && !firstReplies.some((r) => r.uci === best.uci)) {
    arrows.push({ key: 'e' + best.uci, from: best.uci.slice(0, 2), to: best.uci.slice(2, 4), tone: 'engine' })
  }
  const episodes = allGames ? group.episodes : group.episodes.slice(0, GAME_LIMIT)
  const path = group.paths[0].value
  const item = mistakes?.items.find((i) => i.key === pick) ?? mistakes?.items[0]
  // Among your mistakes, a reply graded as one is named and not offered first.
  const avoid = mistakes ? new Set(firstReplies.filter((r) => r.verdict.status === 'scored' && r.verdict.mistake).map((r) => r.uci)) : undefined
  const addResponse = (
    <AddResponse group={group} color={color} best={best} replies={firstReplies} avoid={avoid} parts={parts} onAdded={onAdded} />
  )

  if (mistakes && item) {
    return (
      <MistakeFocus group={group} color={color} settings={settings} window={window} verdicts={verdicts} stat={stat}
        mistakes={mistakes} item={item} onPick={setPick} addResponse={addResponse}>
        {children}
      </MistakeFocus>
    )
  }

  return (
    <>
      <div className="position-diagram">
        <EvalFrame area="analysis" fen={group.fen} orientation={color}>
          <Board fen={group.fen} orientation={color} coordinates={settings?.coordinates}
            lastMove={{ from: entry.played.from, to: entry.played.to }} arrows={arrows}
            label={`After ${moveText(entry.played)}, ${sideName(color)} to move · ${shortLineText(path)}`} />
        </EvalFrame>
        <p className="muted small dev-legend">
          <span className="legend-played">Dashed: your replies</span>
          {best && !firstReplies.some((r) => r.uci === best.uci) && <span className="legend-engine"> · Solid: Stockfish</span>}
        </p>
      </div>
      {/* One column beside the board: the board's height never opens a gap between these. */}
      <div className="deviation-side">
        <section className="card engine-card">
          <EngineArea area="analysis" fen={group.fen} place="top" />
        </section>
        {children}
        <section className="card study-panel departure-info deviation-info">
          <h3>{shortLineText(path)}</h3>
          {group.paths.length > 1 && (
            <details>
              <summary className="small">{plural(group.paths.length, 'move order')} reach this position</summary>
              <ul className="small dev-paths">
                {group.paths.map(({ value, count }) => <li key={value.map((m) => m.san).join(' ')}>{lineText(value)} <span className="muted">×{count}</span></li>)}
              </ul>
            </details>
          )}
          <dl className="dev-facts">
            <OpponentFacts group={group} />
            <div>
              <dt>You</dt>
              <dd className="dev-replies">
                {firstReplies.map((r) => (
                  <span key={r.uci} className="dev-reply">
                    <strong>{moveText({ san: r.san, color, moveNo: r.moveNo })}</strong>
                    <span className="muted">×{r.count}</span> <VerdictChip verdict={r.verdict} />
                  </span>
                ))}
              </dd>
            </div>
            {best && (
              <div>
                <dt>Stockfish</dt>
                <dd>{best.san} <span className="muted small">{formatScore(best.score)} for you</span></dd>
              </div>
            )}
          </dl>

          <h3 className="dev-games-title">{plural(group.episodes.length, 'game')}</h3>
          <ol className="dev-games">
            {episodes.map(({ row, deviation }) => {
              const v = verdicts.get(deviation)!
              const link = gameLink(row.sourceId)
              const site = row.provider ? providers[row.provider] : link?.site
              const label = `${day(row)} · vs ${opponentOf(row, color)}${site ? ' · ' + site : ''}`
              return (
                <li key={(row.sourceId ?? row.number) + ':' + deviation.episode} className={'dev-game status-' + v.status}>
                  <div className="dev-game-head">
                    {link ? <a className="link" href={link.href} target="_blank" rel="noopener noreferrer">{label}</a> : <span>{label}</span>}
                    <span className="small">
                      {v.status === 'mistake' ? <strong className="dev-mistake">Mistake on move {v.replies[v.first].reply.moveNo}</strong>
                        : STATUS_TEXT[v.status]}
                      {stopText(v)}
                    </span>
                  </div>
                  {deviation.episode > 0 && (
                    <span className="muted small">Deviation {deviation.episode + 1} in this game, after {moveText(deviation.played)}</span>
                  )}
                  {v.replies.length > 0 && (
                    <div className="dev-game-moves">
                      {v.replies.map(({ reply, verdict }, i) => (
                        <span key={reply.ply} className={i === v.first ? 'dev-move first-mistake' : 'dev-move'}>
                          {moveText({ san: reply.san, color, moveNo: reply.moveNo })}
                          {reply.inBook && <span className="muted small" title="The game was back in your repertoire"> (prep)</span>}
                          {' '}<VerdictChip verdict={verdict} />
                        </span>
                      ))}
                    </div>
                  )}
                </li>
              )
            })}
          </ol>
          {group.episodes.length > GAME_LIMIT && (
            <button className="link" onClick={() => setAllGames(!allGames)}>
              {allGames ? 'Show fewer games' : 'Show all ' + plural(group.episodes.length, 'game')}
            </button>
          )}
          {addResponse}
        </section>
      </div>
    </>
  )
}

/** Where your opponent left your repertoire, with its prepared replies: rows of a `dev-facts` list. Never judged. */
function OpponentFacts({ group }: { group: DeviationGroup }) {
  return group.entries.map(({ value, count }) => (
    <div key={value.before.key + value.played.san}>
      <dt>Opponent</dt>
      <dd>
        <strong>{moveText(value.played)}</strong>
        {group.entries.length > 1 && <span className="muted"> ×{count}</span>}
        <span className="muted small"> · not scored</span>
        <span className="dev-prep">
          Prep {preparedReplies(value.before).map((m) => <strong key={m.id} className="prepared-move">{moveText(m)}</strong>)}
        </span>
      </dd>
    </div>
  ))
}

/** The moves from the deviation to your mistake in one game, each side's role marked. */
function MistakeContext({ game, color, verdict }: { game: MistakeGame; color: Color; verdict: EpisodeVerdict | undefined }) {
  const own = new Map(verdict?.replies.map(({ reply, verdict: v }) => [reply.ply, v]) ?? [])
  const moves = game.row.result.moves.slice(game.deviation.ply, game.reply.ply + 1)
  return (
    <p className="dev-context" aria-label="Moves from your opponent’s deviation to your mistake">
      {moves.map((move, i) => {
        const ply = game.deviation.ply + i
        const text = moveText(move, i === 0 || move.color === 'w')
        if (i === 0) return <span key={ply} className="ctx-deviation" title="Your opponent left your repertoire">{text}</span>
        if (ply === game.reply.ply) return <span key={ply} className="ctx-mistake">{text}</span>
        const v = move.color === color ? own.get(ply) : undefined
        return <span key={ply}>{text}{v && <> <VerdictChip verdict={v} /></>}</span>
      })}
    </p>
  )
}

/**
 * "Only with mistakes": the position where your opponent left your repertoire, and only your
 * significant mistakes after it (within your move window), each on its own board with your move
 * and Stockfish's. Replies that weren't mistakes, and unscored ones, are not shown here.
 */
function MistakeFocus({ group, color, settings, window, verdicts, stat, mistakes, item, onPick, addResponse, children }: {
  group: DeviationGroup
  color: Color
  settings?: PracticeSettings
  window: number
  verdicts: Map<OpponentDeviation, EpisodeVerdict>
  stat: GroupCounts
  mistakes: GroupMistakes
  item: MistakeItem
  onPick(key: string): void
  addResponse: React.ReactNode
  children: React.ReactNode
}) {
  const path = group.paths[0].value
  const game = item.games[0]
  const before = game.row.result.moves[game.reply.ply - 1]
  const best = item.verdict.best
  const yours = moveText({ san: item.san, color, moveNo: item.moveNo })
  const bestText = moveText({ san: best.san, color, moveNo: item.moveNo })
  const arrows: BoardArrow[] = [{ key: 'm' + item.uci, from: item.uci.slice(0, 2), to: item.uci.slice(2, 4), tone: 'mistake' }]
  if (best.uci !== item.uci) arrows.push({ key: 'e' + best.uci, from: best.uci.slice(0, 2), to: best.uci.slice(2, 4), tone: 'engine' })
  const others = group.episodes.length - mistakes.games
  const rest = [
    stat.pending ? `${stat.pending} not scored yet` : '',
    stat.unscored ? `${stat.unscored} without a usable score` : '',
    others - stat.pending - stat.unscored > 0 ? `${others - stat.pending - stat.unscored} without a mistake` : '',
  ].filter(Boolean)
  return (
    <>
      <div className="position-diagram">
        <EvalFrame area="analysis" fen={item.fen} orientation={color}>
          <Board fen={item.fen} orientation={color} coordinates={settings?.coordinates}
            lastMove={before ? { from: before.from, to: before.to } : null} arrows={arrows}
            label={`Your mistake ${yours}, ${nthText(game.nth)} ${moveText(group.entries[0].value.played)} · ${shortLineText(path)}`} />
        </EvalFrame>
        <p className="muted small dev-legend">
          <span className="legend-mistake">Red: your move</span>
          <span className="legend-engine"> · Blue: Stockfish’s {best.san}</span>
        </p>
      </div>
      <div className="deviation-side">
        <section className="card engine-card">
          <EngineArea area="analysis" fen={item.fen} place="top" />
        </section>
        {children}
        <section className="card study-panel departure-info deviation-info mistake-focus">
          <h3>{shortLineText(path)}</h3>
          <dl className="dev-facts">
            <OpponentFacts group={group} />
          </dl>
          <h3 className="dev-games-title">Your mistakes after it</h3>
          <p className="small">
            {plural(mistakes.moves, 'mistake')} in {mistakes.games} of {plural(group.episodes.length, 'game')}, in
            your next {plural(window, 'move')} after the deviation{rest.length ? <>. Other games: {rest.join(', ')}</> : null}.
          </p>
          <div className="mistake-list" role="group" aria-label="Your mistakes after this deviation">
            {mistakes.items.map((m) => {
              const first = Math.min(...m.games.map((g) => g.nth))
              return (
                <button key={m.key} type="button" className="mistake-row" aria-pressed={m === item} onClick={() => onPick(m.key)}>
                  <span className="mistake-move">
                    <strong>{moveText({ san: m.san, color, moveNo: m.moveNo })}</strong> <VerdictChip verdict={m.verdict} />
                  </span>
                  <span className="small muted">{nthText(first)}</span>
                  <span className="small">{plural(m.games.length, 'game')}</span>
                </button>
              )
            })}
          </div>
          <div className="mistake-detail">
            <MistakeContext game={game} color={color} verdict={verdicts.get(game.deviation)} />
            <p className="small">
              <strong className="dev-mistake">{yours}</strong>{' '}
              {item.verdict.mate ? MATE_LABEL[item.verdict.mate].label.toLowerCase() : `loses ${pawns(item.verdict.loss ?? 0)} pawns`}:{' '}
              {formatScore(item.verdict.played)} for you, Stockfish’s <strong>{bestText}</strong> {formatScore(best.score)} · depth {item.verdict.depth}
            </p>
          </div>
          <h3 className="dev-games-title">{plural(item.games.length, 'game')} with {yours}</h3>
          <ol className="dev-games">
            {item.games.map((g) => {
              const link = gameLink(g.row.sourceId)
              const site = g.row.provider ? providers[g.row.provider] : link?.site
              const label = `${day(g.row)} · vs ${opponentOf(g.row, color)}${site ? ' · ' + site : ''}`
              return (
                <li key={(g.row.sourceId ?? g.row.number) + ':' + g.deviation.episode} className="dev-game status-mistake">
                  <div className="dev-game-head">
                    {link ? <a className="link" href={link.href} target="_blank" rel="noopener noreferrer">{label}</a> : <span>{label}</span>}
                    <span className="small"><strong className="dev-mistake">Mistake on move {g.reply.moveNo}</strong> · {nthText(g.nth)}</span>
                  </div>
                  {g.deviation.episode > 0 && (
                    <span className="muted small">Deviation {g.deviation.episode + 1} in this game, after {moveText(g.deviation.played)}</span>
                  )}
                </li>
              )
            })}
          </ol>
          {addResponse}
        </section>
      </div>
    </>
  )
}

function AddResponse({ group, color, best, replies, avoid, parts, onAdded }: {
  group: DeviationGroup
  color: Color
  best: { uci: string; san: string } | null
  replies: { san: string; uci: string; count: number }[]
  /** Your replies graded as mistakes: labelled, and not the first choice. */
  avoid?: ReadonlySet<string>
  parts: BookPart[]
  onAdded(message: string): void
}) {
  const formId = useId()
  const [entryIndex, setEntryIndex] = useState(0)
  const entry = group.entries[entryIndex]?.value ?? group.entries[0].value
  const live = useMemo(() => parts.map((p) => new Set(getLive(p.rep).order.map((x) => x.key))), [parts])
  const targets = parts.filter((_, i) => live[i].has(entry.before.key))
  const [partIndex, setPartIndex] = useState(0)
  const part = targets[partIndex] ?? targets[0]
  const choices = [
    ...replies.map((r) => ({ san: r.san, label: avoid?.has(r.uci) ? 'Your move · mistake' : 'Your move', mistake: !!avoid?.has(r.uci) })),
    ...(best && !replies.some((r) => r.uci === best.uci) ? [{ san: best.san, label: 'Stockfish', mistake: false }] : []),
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
      return new Chess(group.fen).move(text).san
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
    <section className="add-response" aria-labelledby={formId + '-title'}>
      <h3 id={formId + '-title'}>Add a response</h3>
      {!targets.length ? (
        <p className="muted small">No selected repertoire reaches this position on its own, so nothing can be added here.</p>
      ) : (
        <form onSubmit={(e) => {
          e.preventDefault()
          void add()
        }}>
          {group.entries.length > 1 && (
            <label className="training-option small">
              After
              <select value={entryIndex} disabled={busy} onChange={(e) => {
                setEntryIndex(Number(e.target.value))
                setPartIndex(0)
              }}>
                {group.entries.map(({ value }, i) => (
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
    </section>
  )
}
