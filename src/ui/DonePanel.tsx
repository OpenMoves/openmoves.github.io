import { Button } from '@mantine/core'
import { useMemo, type ReactNode } from 'react'
import type { Color } from '../pgn/types'
import { conflicts, keptMoves, linesInDepth, routeTo, totals, visibleBranches, type Decision, type PNode, type Repertoire } from '../repertoire'
import { moveText, plural, shortLineText, sideName } from './format'
import { NextButton } from './NextButton'

interface Props {
  rep: Repertoire
  color: Color
  version: number
  unreviewed: number
  /** Every position was reviewed, your own moves' included. */
  done: boolean
  /** The button that saves to Study, shown once done. It has the keys (see NextButton). */
  save: ReactNode
  /** Left out when there is no position to go to. */
  onRestart?(): void
  onNextUnreviewed(): void
  onJump(p: PNode): void
}

export function DonePanel({ rep, color, version, unreviewed, done, save, onRestart, onNextUnreviewed, onJump }: Props) {
  const kept = useMemo(() => `${totals(rep).lines.toLocaleString()} of ${plural(linesInDepth(rep), 'line')} kept`, [rep, version])
  const multiple = useMemo(
    () =>
      visibleBranches(rep, 'mine', color).filter((b) => keptMoves(b).length > 1),
    [rep, color, version],
  )
  const clashes = useMemo(() => conflicts(rep, color), [rep, color, version])
  // The keys are for the first button of the row.
  const First = done || unreviewed > 0 ? Button : NextButton

  return (
    <div className="card done">
      <h2>{done ? 'All done' : kept}</h2>
      {done && <p>{kept}</p>}
      {multiple.length > 0 && (
        <div className="multi">
          <p>Alternatives for {sideName(color)} ({multiple.length})</p>
          <ul>
            {multiple.slice(0, 12).map((b) => (
              <li key={b.id}>
                <button className="link" onClick={() => onJump(b)}>
                  {routeTo(rep, b).length ? shortLineText(routeTo(rep, b)) : 'Starting position'}
                </button>{' '}
                <span className="muted">
                  →{' '}
                  {keptMoves(b).map((c) => c.san).join(', ')}
                </span>
              </li>
            ))}
            {multiple.length > 12 && <li className="muted">…and {multiple.length - 12} more</li>}
          </ul>
        </div>
      )}
      {clashes && clashes.length > 0 && (
        <div className="multi">
          <p>Similar positions, different moves ({clashes.length})</p>
          <ul className="clashes">
            {clashes.slice(0, 8).map((c) => (
              <li key={`${c.a.pos.id}-${c.b.pos.id}`}>
                <ClashSide rep={rep} d={c.a} onJump={onJump} />
                <ClashSide rep={rep} d={c.b} onJump={onJump} />
                <span className="muted">
                  {c.distance === 0 ? 'Same position, different move order' : `${plural(c.distance, 'square')} different`}
                </span>
              </li>
            ))}
            {clashes.length > 8 && <li className="muted">…and {clashes.length - 8} more</li>}
          </ul>
        </div>
      )}
      {(done || onRestart) && (
        <div className="row-actions">
          {done && save}
          {unreviewed > 0 && (
            <NextButton title="Next unreviewed position" variant="filled" onClick={onNextUnreviewed}>
              Review {plural(unreviewed, 'skipped position')}
            </NextButton>
          )}
          {onRestart && <First title="First position" onClick={onRestart}>First position</First>}
        </div>
      )}
    </div>
  )
}

function ClashSide({ rep, d, onJump }: { rep: Repertoire; d: Decision; onJump(p: PNode): void }) {
  const route = routeTo(rep, d.pos)
  const where = route.length ? shortLineText(route, 6) : 'the starting position'
  return (
    <div>
      <strong>{moveText(d.move)}</strong> after{' '}
      {d.pos.moves.length > 1 ? (
        <button className="link" onClick={() => onJump(d.pos)} title="Review this position">
          {where}
        </button>
      ) : (
        <span>{where}</span>
      )}
    </div>
  )
}
