import { Button, Switch } from '@mantine/core'
import { useMemo, useState } from 'react'
import type { Color } from '../pgn/types'
import {
  arrival,
  mainContinuation,
  moveComments,
  moveNags,
  routeTo,
  subtreeStats,
  type PNode,
  type Repertoire,
  type RNode,
  type SimilarDecision,
} from '../repertoire'
import { engineChoice, targetOf, uciOf, useAnalysis, type MoveEval } from '../engine/analysis'
import { useEvaluationSwitch } from '../engine/evaluation'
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
  onHoverChild(id: number | null): void
  onPreview(n: RNode | null): void
  onToggle(c: RNode): void
  onOnly(c: RNode): void
  onAll(on: boolean): void
  onUndo(): void
  canUndo: boolean
}

export function BranchPanel({
  rep, node, color, version, hoverChild, similar, onHoverChild, onPreview, onToggle, onOnly, onAll, onUndo, canUndo,
}: Props) {
  const mine = node.turn === color

  const rows = useMemo(
    () =>
      node.moves.map((c) => ({
        c,
        lines: subtreeStats(c).lines,
        cont: mainContinuation(c, 6),
        comments: moveComments(c),
        nags: splitNags(moveNags(c)),
      })),
    // Switches are edited in place, so `version` (not the node) says when stats are stale.
    [node, version],
  )
  const kept = node.moves.filter((c) => c.enabled).length
  const came = arrival(rep, node)

  const similarFor = (c: RNode) => {
    const uci = uciOf(c)
    return uci ? similar.filter((d) => uciOf(d.move) === uci) : []
  }

  // Stockfish, while the Evaluation is on: a score per candidate (White's point of view), graded
  // against the best one.
  const engine = useAnalysis()
  const evaluation = useEvaluationSwitch('reduce')
  const target = useMemo(() => targetOf(node), [node])
  const result = evaluation ? engine.get(target) : undefined
  const evals = node.moves.map((c): MoveEval | undefined => {
    const uci = uciOf(c)
    return uci ? result?.moves.get(uci) : undefined
  })
  const scored = evals.filter((e): e is MoveEval => !!e)
  const choice = evaluation ? engineChoice(node) : null
  // Wait for all displayed candidates at the selected depth. The open
  // search may later find a stronger move that Only this cannot select.
  const ranked = engine.status === 'ready' && !!result?.movesDone && result.fen === node.fen &&
    evals.every((e, i) => e && e.uci === uciOf(node.moves[i]) && e.depth >= engine.settled &&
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
      <div className="drill-context">
        <span className={`badge ${mine ? 'reason-new' : 'reason-due'}`} title={`${sideName(node.turn)} to move`}>
          {mine ? 'Your move' : 'Opponent’s move'}
        </span>
      </div>
      <h2>{came ? `After ${moveText(came)}` : 'Starting position'}</h2>
      <ol className="cands">
        {rows.map(({ c, lines, cont, comments, nags }, i) => (
          <li
            key={c.id}
            className={`cand${c.enabled ? '' : ' off'}${hoverChild === c.id ? ' focused' : ''}`}
            onMouseEnter={() => onHoverChild(c.id)}
            onMouseLeave={() => onHoverChild(null)}
          >
            <Switch
              className="cand-toggle"
              checked={c.enabled}
              onChange={() => onToggle(c)}
              onFocus={() => onHoverChild(c.id)}
              onBlur={() => onHoverChild(null)}
              title={`${c.enabled ? 'Switch off' : 'Switch on'} ${moveText(c)}${i < 9 ? ` (${i + 1})` : ''}`}
              label={(
                <>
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
                </>
              )}
            />
            <div className="cand-side">
              {evaluation && engine.status !== 'failed' && uciOf(c) && (
                <EvalChip ev={evals[i]} quality={grades[i]} live={!result?.movesDone} />
              )}
              {i === 0 && node.moves.length > 1 && <span className="badge">Main line</span>}
              <Button
                size="xs"
                variant={preferred[i] ? 'light' : 'default'}
                aria-description={preferred[i] ? 'Stockfish’s top choice among these moves' : undefined}
                onClick={() => onOnly(c)}
                disabled={c.enabled && kept === 1}
                title={`Keep only ${moveText(c)}${i < 9 ? ` (Shift+${i + 1})` : ''}`}
              >
                Only this
              </Button>
              {i < 9 && <kbd aria-hidden="true">{i + 1}</kbd>}
            </div>
            <div className="cand-body">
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
                  {lines > 1 && <span className="muted">· {plural(lines, 'line')}</span>}
                </div>
              )}
              {comments.length > 0 && (
                <p className="cand-comment" title={comments.join(' ')}>
                  {comments.join(' ')}
                </p>
              )}
            </div>
          </li>
        ))}
      </ol>

      {kept === 0 && came && <p className="warn">This line ends after {moveText(came)}.</p>}

      <div className="bulk">
        <Button size="sm" onClick={() => onAll(true)} disabled={kept === node.moves.length} title="Keep all (A)">
          Keep all
        </Button>
        <Button size="sm" variant="subtle" onClick={() => onAll(false)} disabled={kept === 0}>
          Remove all
        </Button>
        <Button size="sm" variant="subtle" ml="auto" onClick={onUndo} disabled={!canUndo} title="Undo the last change (U or Ctrl/⌘+Z)">
          <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true">
            <path
              d="M7.5 5 3.5 9l4 4M4 9h7.5a4.5 4.5 0 0 1 0 9H9"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          Undo
        </Button>
      </div>
    </div>
  )
}

/** The file's comments on this position. */
export function PositionNote({ comments }: { comments: string[] }) {
  return (
    <section className="card position-note">
      <h2>PGN note</h2>
      {comments.map((text, i) => <Comment key={i} text={text} />)}
    </section>
  )
}

/** One comment; long ones are folded. */
function Comment({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > 280
  return (
    <p>
      {long && !open ? `${text.slice(0, 260).trimEnd()}… ` : `${text} `}
      {long && (
        <button className="link" onClick={() => setOpen((v) => !v)}>
          {open ? 'Show less' : 'Show more'}
        </button>
      )}
    </p>
  )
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
  const kept = node.moves.filter((c) => c.enabled)
  return (
    <section className="card similar">
      <h2>Similar positions</h2>
      <ul>
        {similar.map((d) => {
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
              <strong>{moveText(d.move)}</strong>
              <span>{d.distance === 0 ? 'Same position' : `${plural(d.distance, 'square')} different`}</span>
              <span className="muted">{shortLineText(routeTo(rep, d.pos), 7)}</span>
              {!here ? (
                <span className="similar-tag">Outside this line</span>
              ) : same ? (
                <span className="similar-tag ok">✓ Kept</span>
              ) : (
                <Button size="xs" onClick={() => onUse(here)}>
                  Only this
                </Button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
