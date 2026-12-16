import { useMemo } from 'react'
import type { Color } from '../pgn/types'
import { conflicts, routeTo, totals, visibleBranches, type Decision, type PNode, type Repertoire } from '../repertoire'
import { moveText, plural, shortLineText, sideName } from './format'

interface Props {
  rep: Repertoire
  color: Color
  version: number
  unreviewed: number
  onDownload(): void
  onPractice(): void
  onRestart(): void
  onNextUnreviewed(): void
  onJump(p: PNode): void
}

export function DonePanel({ rep, color, version, unreviewed, onDownload, onPractice, onRestart, onNextUnreviewed, onJump }: Props) {
  const t = useMemo(() => totals(rep), [rep, version])
  const multiple = useMemo(
    () =>
      visibleBranches(rep, 'mine', color).filter((b) => b.moves.filter((c) => c.enabled).length > 1),
    [rep, color, version],
  )
  const pct = rep.original.lines ? Math.round((t.lines / rep.original.lines) * 100) : 100
  const clashes = useMemo(() => conflicts(rep, color), [rep, color, version])

  return (
    <div className="card done">
      <h2>{plural(t.lines, 'line')} kept ({pct}%)</h2>
      {unreviewed > 0 && (
        <p className="warn">
          <button className="link" onClick={onNextUnreviewed}>
            Review {plural(unreviewed, 'skipped position')}
          </button>
        </p>
      )}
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
                  {b.moves
                    .filter((c) => c.enabled)
                    .map((c) => c.san)
                    .join(', ')}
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
      <div className="row-actions">
        <button className="btn primary" onClick={onDownload}>
          Export PGN
        </button>
        <button className="btn" onClick={onPractice} title={`Practice as ${sideName(color)}`}>
          Practice these lines →
        </button>
        <button className="btn ghost" onClick={onRestart}>
          First position
        </button>
      </div>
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
