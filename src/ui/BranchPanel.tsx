import { useMemo, useState, type ReactNode } from 'react'
import type { Color } from '../pgn/types'
import {
  arrival,
  mainContinuation,
  moveChapters,
  moveComments,
  moveNags,
  positionComments,
  routeTo,
  subtreeStats,
  type PNode,
  type Repertoire,
  type RNode,
  type SimilarDecision,
} from '../repertoire'
import { DEPTHS, engineChoice, targetOf, uciOf, useAnalysis, type MoveEval } from '../engine/analysis'
import { formatScore, grade, moverValue, QUALITY_LABEL, type Quality } from '../engine/score'
import { moveText, plural, shortLineText, sideName, splitNags } from './format'

interface Props {
  rep: Repertoire
  /** The branch point: a position, wherever and however often it occurs in the file. */
  node: PNode
  color: Color
  /** Changes whenever the tree is edited. */
  version: number
  hoverChild: number | null
  /** Your settled choices in positions like this one (see ReviewScreen). */
  similar: SimilarDecision[]
  /** List them here too. Wide layouts list them left of the board instead. */
  similarHere: boolean
  onHoverChild(id: number | null): void
  onPreview(n: RNode | null): void
  onToggle(c: RNode): void
  onOnly(c: RNode): void
  onAll(on: boolean): void
}

export function BranchPanel({
  rep, node, color, version, hoverChild, similar, similarHere, onHoverChild, onPreview, onToggle, onOnly, onAll,
}: Props) {
  const mine = node.turn === color
  const multiChapter = rep.games.length > 1

  const rows = useMemo(
    () =>
      node.moves.map((c) => ({
        c,
        stats: subtreeStats(c),
        cont: mainContinuation(c, 6),
        comments: moveComments(c),
        nags: splitNags(moveNags(c)),
      })),
    // Switches are edited in place, so `version` (not the node) says when stats are stale.
    [node, version],
  )
  const context = useMemo(() => positionComments(node), [node])
  const kept = node.moves.filter((c) => c.enabled).length
  const came = arrival(rep, node)

  const similarFor = (c: RNode) => {
    const uci = uciOf(c)
    return uci ? similar.filter((d) => uciOf(d.move) === uci) : []
  }

  // Stockfish: a score per candidate (White's point of view), graded against the best one.
  const engine = useAnalysis()
  const target = useMemo(() => targetOf(node), [node])
  const result = engine.enabled ? engine.get(target) : undefined
  const evals = node.moves.map((c): MoveEval | undefined => {
    const uci = uciOf(c)
    return uci ? result?.moves.get(uci) : undefined
  })
  const scored = evals.filter((e): e is MoveEval => !!e)
  const depthNow = scored.length < target.moves.length ? 0 : Math.min(...scored.map((e) => e.depth))
  const choice = engine.enabled ? engineChoice(node) : null
  // Wait for all displayed candidates at the selected depth. The open
  // search may later find a stronger move that Only this cannot select.
  const ranked = engine.status === 'ready' && !!result?.movesDone && result.fen === node.fen &&
    evals.every((e, i) => e && e.uci === uciOf(node.moves[i]) && e.depth >= engine.depth &&
      Number.isFinite(moverValue(e.score, node.turn)) && e.score.mate !== 0)
  const settled = ranked && result.bestDone
  const bestInFile = Math.max(...scored.map(e => moverValue(e.score, node.turn)))
  const top = choice ? Math.max(bestInFile, moverValue(choice.score, node.turn)) : bestInFile
  const quality = (e: MoveEval | undefined): Quality | undefined =>
    e && settled ? grade(top - moverValue(e.score, node.turn)) : undefined

  const preferred = evals.map(e => ranked && e && moverValue(e.score, node.turn) === bestInFile)
  const grades = evals.map(quality)

  return (
    <div className="card branch">
      <div className={`turn ${mine ? 'mine' : 'theirs'}`}>
        <span className="turn-pill" title={`${sideName(node.turn)} to move`}>
          {mine ? 'Your move' : 'Opponent’s move'}
        </span>
        {came && <span className="turn-side">After {moveText(came)}</span>}
      </div>
      {context.map((text, i) => (
        <Context key={`${node.id}:${i}`} text={text} />
      ))}

      {similarHere && similar.length > 0 && (
        <SimilarBox key={node.id} rep={rep} node={node} similar={similar} onPreview={onPreview} onUse={onOnly} />
      )}

      {target.moves.length > 0 && <EngineBar depthNow={depthNow} done={!!result?.movesDone} />}

      <ol className="cands">
        {rows.map(({ c, stats, cont, comments, nags }, i) => (
          <li
            key={c.id}
            className={`cand${c.enabled ? '' : ' off'}${hoverChild === c.id ? ' focused' : ''}`}
            onMouseEnter={() => onHoverChild(c.id)}
            onMouseLeave={() => onHoverChild(null)}
          >
            <button
              className="cand-toggle"
              role="switch"
              aria-checked={c.enabled}
              onClick={() => onToggle(c)}
              onFocus={() => onHoverChild(c.id)}
              onBlur={() => onHoverChild(null)}
              title={`${c.enabled ? 'Switch off' : 'Switch on'} ${moveText(c)}${i < 9 ? ` (${i + 1})` : ''}`}
            >
              <span className="switch" aria-hidden="true">
                <span />
              </span>
              <span className="cand-move">
                {moveText(c)}
                {nags.quality && <span className="nag">{nags.quality}</span>}
              </span>
              {nags.other && <span className="nag-other">{nags.other}</span>}
              {similarFor(c).length > 0 && (
                <span
                  className="sim-pill"
                  title={`You play this in ${plural(similarFor(c).length, 'similar position')}`}
                >
                  ≈ Same move
                </span>
              )}
            </button>
            <div className="cand-side">
              {engine.enabled && engine.status !== 'failed' && uciOf(c) && (
                <EvalChip ev={evals[i]} quality={grades[i]} live={!result?.movesDone} />
              )}
              {i === 0 && node.moves.length > 1 && <span className="badge">Main line</span>}
              <button
                className={preferred[i] ? 'btn tiny engine-best' : 'btn tiny'}
                aria-description={preferred[i] ? 'Stockfish’s top choice among these moves' : undefined}
                onClick={() => onOnly(c)}
                disabled={c.enabled && kept === 1}
                title={`Keep only ${moveText(c)}${i < 9 ? ` (Shift+${i + 1})` : ''}`}
              >
                Only this
              </button>
              {i < 9 && <kbd aria-hidden="true">{i + 1}</kbd>}
            </div>
            <div className="cand-body">
              <div className="cand-stats">
                {plural(stats.lines, 'line')}
                {stats.branches > 0 && <> · {plural(stats.branches, 'branch', 'branches')}</>}
                {stats.lastMoveNo > 0 && <> · to move {stats.lastMoveNo}</>}
              </div>
              {cont.moves.length > 0 && (
                <div className="cand-cont" aria-label="Main continuation">
                  {cont.moves.map((m, j) => (
                    <span
                      key={m.id}
                      className="mv"
                      onMouseEnter={() => onPreview(m)}
                      onMouseLeave={() => onPreview(null)}
                    >
                      {moveText(m, j === 0)}
                    </span>
                  ))}
                  {cont.more && <span className="muted">…</span>}
                </div>
              )}
              {comments.length > 0 && (
                <p className="cand-comment" title={comments.join(' ')}>
                  {comments.join(' ')}
                </p>
              )}
              {multiChapter && <ChapterList rep={rep} node={c} />}
            </div>
          </li>
        ))}
      </ol>

      {choice && (
        <p className="engine-note">
          <span className="engine-dot" aria-hidden="true" />
          <span>
            Stockfish · <strong>{nextMoveText(node, choice.san)}</strong> ({formatScore(choice.score)}) · Outside repertoire
          </span>
        </p>
      )}

      {kept === 0 && came && <p className="warn">This line ends after {moveText(came)}.</p>}

      <div className="bulk">
        <button className="btn small" onClick={() => onAll(true)} disabled={kept === node.moves.length} title="Keep all (A)">
          Keep all
        </button>
        <button className="btn small ghost" onClick={() => onAll(false)} disabled={kept === 0}>
          Remove all
        </button>
      </div>
    </div>
  )
}

function ChapterList({ rep, node }: { rep: Repertoire; node: RNode }) {
  const names = moveChapters(node).map((i) => rep.titles[i])
  if (names.length === rep.games.length) return <div className="cand-chapters">All chapters</div>
  if (names.length <= 2) return <div className="cand-chapters">{names.join(' · ')}</div>
  return (
    <div className="cand-chapters" title={names.join('\n')}>
      {names.length} chapters · {names.slice(0, 2).join(' · ')} …
    </div>
  )
}

/** The comment on the move that led to this position; long ones are folded. */
function Context({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 280
  return (
    <blockquote className="context">
      {long && !open ? `${text.slice(0, 260).trimEnd()}… ` : `${text} `}
      {long && (
        <button className="link" onClick={() => setOpen((v) => !v)}>
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </blockquote>
  )
}

/** "6.Be2" / "6…Nc6" for a move played from this branch position. */
function nextMoveText(node: PNode, san: string): string {
  const n = Number(node.fen.split(' ')[5]) || 1
  return node.turn === 'w' ? `${n}.${san}` : `${n}…${san}`
}

function EvalChip({ ev, quality, live }: { ev: MoveEval | undefined; quality: Quality | undefined; live: boolean }) {
  if (!ev) {
    return (
      <span className="eval pending" title="Waiting for Stockfish">
        …
      </span>
    )
  }
  const verdict = quality ? `${QUALITY_LABEL[quality]}. ` : ''
  return (
    <span
      className={`eval${quality ? ` q-${quality}` : ''}${live ? ' live' : ''}`}
      title={`${verdict}Stockfish at depth ${ev.depth}, from White’s perspective.`}
    >
      {formatScore(ev.score)}
    </span>
  )
}

function EngineBar({ depthNow, done }: { depthNow: number; done: boolean }) {
  const engine = useAnalysis()
  let status: ReactNode = 'Off'
  if (engine.enabled) {
    status = null
    if (engine.status === 'loading') status = 'Loading…'
    else if (engine.status === 'failed')
      status = (
        <>
          Couldn’t start Stockfish.{' '}
          <button className="link" onClick={() => engine.retry()}>
            Try again
          </button>
        </>
      )
    else if (engine.status === 'ready')
      status = done ? (
        <>White’s perspective</>
      ) : (
        <>
          <span className="pulse" aria-hidden="true" />
          Analyzing {depthNow}/{engine.depth}
        </>
      )
  }
  return (
    <div className="engine-bar">
      <button
        className="engine-toggle"
        role="switch"
        aria-checked={engine.enabled}
        onClick={() => engine.setEnabled(!engine.enabled)}
        title="Score each move with Stockfish, and show its choice when it isn’t one of them"
      >
        <span className="switch" aria-hidden="true">
          <span />
        </span>
        Move scores
      </button>
      <span className="engine-status" aria-live="polite">
        {status}
      </span>
      {engine.enabled && engine.status !== 'failed' && (
        <label className="engine-depth" title="How deep Stockfish searches, for these scores and the Evaluation">
          Depth
          <select value={engine.depth} onChange={(e) => engine.setDepth(Number(e.target.value))}>
            {DEPTHS.map((d) => (
              <option key={d} value={d}>
                {d}
                {d === DEPTHS[0] ? ' (fast)' : d === DEPTHS[DEPTHS.length - 1] ? ' (deep)' : ''}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  )
}

/** How many similar positions are listed before "Show all". */
const SIMILAR_SHOWN = 3

/** Reminder of what you play in positions that look like this one. */
export function SimilarBox({
  rep,
  node,
  similar,
  onPreview,
  onUse,
}: {
  rep: Repertoire
  node: PNode
  similar: SimilarDecision[]
  onPreview(n: RNode | null): void
  onUse(c: RNode): void
}) {
  const [showAll, setShowAll] = useState(false)
  const shown = showAll ? similar : similar.slice(0, SIMILAR_SHOWN)
  const kept = node.moves.filter((c) => c.enabled)
  return (
    <div className="similar">
      <div className="similar-head">Similar positions</div>
      <ul className={showAll ? 'expanded' : undefined}>
        {shown.map((d) => {
          const uci = uciOf(d.move)
          const here = node.moves.find((c) => uciOf(c) === uci)
          const same = !!here && kept.length === 1 && kept[0] === here
          const off = !!here && !here.enabled
          return (
            <li
              key={d.pos.id}
              className={off ? 'off' : same ? 'same' : ''}
              onMouseEnter={() => onPreview(arrival(rep, d.pos))}
              onMouseLeave={() => onPreview(null)}
            >
              <strong className="similar-move">{moveText(d.move)}</strong>
              <span className="similar-where">
                <span className="similar-dist">
                  {d.distance === 0 ? 'Same position' : `${plural(d.distance, 'square')} different`}
                </span>{' '}
                · {shortLineText(routeTo(rep, d.pos), 7)}
              </span>
              {!here ? (
                <span className="similar-tag">Outside this line</span>
              ) : same ? (
                <span className="similar-tag ok">✓ Kept</span>
              ) : (
                <button className="btn tiny" onClick={() => onUse(here)}>
                  Only this
                </button>
              )}
            </li>
          )
        })}
      </ul>
      {similar.length > SIMILAR_SHOWN && (
        <button className="link similar-more" onClick={() => setShowAll((v) => !v)} aria-expanded={showAll}>
          {showAll ? 'Show fewer' : `Show all ${similar.length}`}
        </button>
      )}
    </div>
  )
}
