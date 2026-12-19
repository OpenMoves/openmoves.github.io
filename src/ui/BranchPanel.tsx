import { Button, Spoiler, Switch } from '@mantine/core'
import { useWindowEvent } from '@mantine/hooks'
import { useMemo, useState, type ReactNode } from 'react'
import { loadPrefs, savePrefs } from '../prefs'
import {
  arrival,
  isDecided,
  mainContinuation,
  moveComments,
  moveNags,
  routeTo,
  linesAfter,
  keptMoves,
  uciOf,
  type PNode,
  type Repertoire,
  type RNode,
  type SimilarDecision,
} from '../repertoire'
import { engineChoice, targetOf, useAnalysis, type MoveEval } from '../engine/analysis'
import { useEvaluationSwitch, type EvalArea } from '../engine/evaluation'
import { formatScore, grade, moverValue, QUALITY_LABEL, type Quality } from '../engine/score'
import { releaseFocus } from './NextButton'
import { moveText, plural, shortLineText, splitNags } from './format'

interface Props {
  /** Whose evaluation switch shows Stockfish's scores. */
  area: EvalArea
  rep: Repertoire
  /** The branch point: a position, wherever and however often it occurs in the file. */
  node: PNode
  /** Changes whenever the tree is edited. */
  version: number
  hoverChild: number | null
  /** The file's comments on this position. */
  notes: string[]
  onHoverChild(id: number | null): void
  onPreview(n: RNode | null): void
  onToggle(c: RNode): void
  onOnly(c: RNode): void
  onAll(on: boolean): void
  onUndo(): void
  canUndo: boolean
  /** Below the moves. */
  children?: ReactNode
}

/**
 * The panel's keys: 1–9 switches a move, and with Shift keeps only that one. A keeps all, U or
 * Ctrl/⌘+Z undoes. `moves`: none while no position is shown. `onKey`: the page's other keys.
 */
export function useSwitchKeys({ moves, suspended, onToggle, onOnly, onAll, onUndo, onKey }: {
  moves?: RNode[]
  suspended: boolean
  onKey?(key: string, event: KeyboardEvent): void
} & Pick<Props, 'onToggle' | 'onOnly' | 'onAll' | 'onUndo'>) {
  useWindowEvent('keydown', (e) => {
    if (suspended) return
    const t = e.target as HTMLElement | null
    // A switch keeps the focus after a click, and takes none of these keys itself.
    if (t && (t.matches('input:not([type=checkbox]), textarea, select') || t.isContentEditable)) return
    const key = e.key.toLowerCase()
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && key === 'z') {
      e.preventDefault()
      onUndo()
      return
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)
    if (digit) {
      const c = moves?.[Number(digit[1]) - 1]
      if (c) {
        e.preventDefault()
        if (e.shiftKey) onOnly(c)
        else onToggle(c)
      }
    } else if (key === 'a' && moves) onAll(true)
    else if (key === 'u') onUndo()
    else onKey?.(key, e)
  })
}

/** A move made on the board: the first one is the only move kept, the next ones are kept too. */
export function playToKeep(node: PNode, uci: string, onToggle: Props['onToggle'], onOnly: Props['onOnly']) {
  const c = node.moves.find((m) => uciOf(m) === uci)
  if (!c) return
  if (!isDecided(node)) onOnly(c)
  else if (!c.enabled) onToggle(c)
}

export function BranchPanel({
  area, rep, node, version, hoverChild, notes, onHoverChild, onPreview, onToggle, onOnly, onAll, onUndo, canUndo, children,
}: Props) {
  const [fullComments, setFullComments] = useState(() => loadPrefs().fullComments)

  const rows = useMemo(
    () =>
      node.moves.map((c) => ({
        c,
        lines: linesAfter(c),
        cont: mainContinuation(c, 6),
        comments: moveComments(c),
        nags: splitNags(moveNags(c)),
      })),
    // Switches are edited in place, so `version` (not the node) says when stats are stale.
    [node, version],
  )
  const kept = keptMoves(node).length
  const came = arrival(rep, node)

  // Stockfish, while the Evaluation is on: a score per candidate (White's point of view), graded
  // against the best one.
  const engine = useAnalysis()
  const evaluation = useEvaluationSwitch(area)
  const target = useMemo(() => targetOf(node), [node])
  const result = evaluation ? engine.get(target) : undefined
  const evals = node.moves.map((c) => result?.moves.get(uciOf(c) ?? ''))
  const choice = evaluation ? engineChoice(node) : null
  // Wait for all displayed candidates at the selected depth. The open
  // search may later find a stronger move that Only this cannot select.
  const ranked = engine.status === 'ready' && !!result?.movesDone && result.fen === node.fen &&
    evals.every((e, i) => e && e.uci === uciOf(node.moves[i]) && e.depth >= engine.settled &&
      Number.isFinite(moverValue(e.score, node.turn)) && e.score.mate !== 0)
  const settled = ranked && result.bestDone
  const bestInFile = Math.max(...evals.flatMap(e => e ? moverValue(e.score, node.turn) : []))
  const top = choice ? Math.max(bestInFile, moverValue(choice.score, node.turn)) : bestInFile
  const preferred = evals.map(e => ranked && e && moverValue(e.score, node.turn) === bestInFile)
  const grades = evals.map(e => e && settled ? grade(top - moverValue(e.score, node.turn)) : undefined)

  return (
    <div className="card branch">
      <div className="branch-head">
        <h2>{came ? `After ${moveText(came)}` : 'Starting position'}</h2>
        {(notes.length > 0 || rows.some((r) => r.comments.length > 0)) && (
          <Switch
            size="xs"
            label="Full comments"
            checked={fullComments}
            onChange={(e) => {
              setFullComments(e.target.checked)
              savePrefs({ fullComments: e.target.checked })
              releaseFocus(e.target)
            }}
          />
        )}
      </div>
      {notes.length > 0 && (
        <div className="context" role="group" aria-label="PGN comments">
          <Folded key={node.id} height={61} open={fullComments}>
            {notes.map((text) => <p key={text}>{text}</p>)}
          </Folded>
        </div>
      )}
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
              onChange={(e) => {
                onToggle(c)
                releaseFocus(e.target)
              }}
              onFocus={() => onHoverChild(c.id)}
              onBlur={(e) => !e.target.closest('.cand:hover') && onHoverChild(null)}
              title={`${c.enabled ? 'Switch off' : 'Switch on'} ${moveText(c)}${i < 9 ? ` (${i + 1})` : ''}`}
              label={(
                <>
                  <span className="cand-move">
                    {moveText(c)}
                    {nags.quality && <span className="nag">{nags.quality}</span>}
                  </span>
                  {nags.other && <span className="nag-other">{nags.other}</span>}
                </>
              )}
            />
            <div className="cand-side">
              {evaluation && engine.status !== 'failed' && uciOf(c) && (
                <EvalChip ev={evals[i]} quality={grades[i]} live={!result?.movesDone} />
              )}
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
            </div>
            <div className="cand-body">
              {cont.moves.length > 0 && (
                <div className="cand-next">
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
                  {lines > 1 && <span>{plural(lines, 'line')}</span>}
                </div>
              )}
              {comments.length > 0 && (
                <Folded height={37} open={fullComments}>
                  <p className="cand-comment">{comments.join(' ')}</p>
                </Folded>
              )}
            </div>
          </li>
        ))}
      </ol>

      {kept === 0 && came && <p className="warn">This line ends after {moveText(came)}.</p>}

      <div className="bulk">
        <Button size="xs" onClick={() => onAll(true)} disabled={kept === node.moves.length} title="Keep all (A)">
          Keep all
        </Button>
        <Button size="xs" variant="subtle" onClick={() => onAll(false)} disabled={kept === 0}>
          Remove all
        </Button>
        <Button size="xs" variant="subtle" ml="auto" onClick={onUndo} disabled={!canUndo} title="Undo the last change (U or Ctrl/⌘+Z)">
          <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true">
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
      {children}
    </div>
  )
}

/** Text cut to a height, with a button for the rest of it. Changing `open` opens or closes it again. */
function Folded({ height, open, children }: { height: number; open: boolean; children: ReactNode }) {
  return (
    <Spoiler key={String(open)} defaultExpanded={open} className="folded" classNames={{ control: 'link' }}
      maxHeight={height} showLabel="Show more" hideLabel="Show less">
      {children}
    </Spoiler>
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

/** The line to a similar position, with the move that sets it apart standing out. */
function SimilarLine({ route }: { route: RNode[] }) {
  const last = route.at(-1)
  if (!last) return 'Starting position'
  return (
    <>
      <span>{shortLineText(route.slice(0, -1), 6)}</span> <b>{moveText(last, last.color === 'w' || route.length === 1)}</b>
    </>
  )
}

/** The moves here that you also play in positions that look like this one, and where. */
export function SimilarBox({
  rep,
  node,
  similar,
  hoverChild,
  onHoverChild,
  onPreview,
  onUse,
}: {
  rep: Repertoire
  node: PNode
  /** Your settled choices in positions like this one that are also moves here (see ReviewScreen). */
  similar: SimilarDecision[]
  /** The move pointed at, here or in the list above. */
  hoverChild: number | null
  onHoverChild(id: number | null): void
  onPreview(n: RNode | null): void
  onUse(c: RNode): void
}) {
  const kept = keptMoves(node)
  return (
    <section className="card similar">
      <h2>Similar positions</h2>
      <ul>
        {node.moves.map((c) => {
          const played = similar.filter((d) => uciOf(d.move) === uciOf(c))
          if (!played.length) return null
          return (
            <li
              key={c.id}
              className={`${c.enabled ? '' : 'off'}${hoverChild === c.id ? ' focused' : ''}`}
              onMouseEnter={() => onHoverChild(c.id)}
              onMouseLeave={() => onHoverChild(null)}
            >
              <strong>{moveText(c)}</strong>
              {kept.length === 1 && kept[0] === c ? (
                <span className="similar-tag">✓ Kept</span>
              ) : (
                <Button size="xs" onClick={() => onUse(c)}>
                  Only this
                </Button>
              )}
              {played.map((d) => (
                <span
                  key={d.pos.id}
                  className="similar-line"
                  title={d.distance === 0 ? 'Same position' : `${plural(d.distance, 'square')} different`}
                  onMouseEnter={() => onPreview(arrival(rep, d.pos))}
                  onMouseLeave={() => onPreview(null)}
                >
                  <SimilarLine route={routeTo(rep, d.pos)} />
                </span>
              ))}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
