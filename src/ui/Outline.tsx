import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { arrival, keptMoves, nextMoveNo, routeTo, type Order, type PNode, type Repertoire, type RNode } from '../repertoire'
import { lineText, shortLineText, sideName } from './format'

interface Props {
  rep: Repertoire
  branches: PNode[]
  current: PNode | null
  order: Order
  onJump(p: PNode): void
  onNextUnreviewed(): void
}

type Row =
  | { kind: 'head'; key: string; label: string }
  | { kind: 'item'; key: number; node: PNode; indent: number; above: PNode | null }

/** The position a position is reached from, along the route the review follows. */
function cameFrom(rep: Repertoire, p: PNode): PNode | null {
  return arrival(rep, p)?.parent?.pos ?? null
}

/** Row height in px; must match `.ol-row` in the stylesheet. Rows are virtualised. */
const ROW = 30
const OVERSCAN = 8

/**
 * Line order: a tree, each branch point indented under the one above it.
 * Depth order: grouped by move ("Move 3 · White"), each with its full line.
 */
function buildRows(rep: Repertoire, branches: PNode[], order: Order): Row[] {
  const rows: Row[] = []
  if (order === 'depth') {
    let ply = -1
    for (const node of branches) {
      if (node.ply !== ply) {
        ply = node.ply
        rows.push({ kind: 'head', key: `h${ply}`, label: `Move ${nextMoveNo(node.fen)} · ${sideName(node.turn)}` })
      }
      rows.push({ kind: 'item', key: node.id, node, indent: 0, above: null })
    }
    return rows
  }
  const shown = new Set(branches)
  const depth = new Map<PNode, number>()
  for (const node of branches) {
    let above = cameFrom(rep, node)
    while (above && !shown.has(above)) above = cameFrom(rep, above)
    const d = above ? (depth.get(above) ?? 0) + 1 : 0
    depth.set(node, d)
    rows.push({ kind: 'item', key: node.id, node, indent: d, above })
  }
  return rows
}

/** The moves since the branch point above, or the whole line (computed only for rows on screen). */
function label(rep: Repertoire, node: PNode, above: PNode | null): string {
  const moves: RNode[] = []
  for (let p: PNode | null = node; p && p !== above; ) {
    const m = arrival(rep, p)
    if (!m) break
    moves.push(m)
    p = m.parent!.pos
  }
  moves.reverse()
  return moves.length ? shortLineText(moves, above ? 6 : 8) : 'Starting position'
}

export function Outline({ rep, branches, current, order, onJump, onNextUnreviewed }: Props) {
  const [open, setOpen] = useState(true)
  const [scrollTop, setScrollTop] = useState(0)
  const [viewHeight, setViewHeight] = useState(320)
  const rows = useMemo(() => buildRows(rep, branches, order), [rep, branches, order])
  const box = useRef<HTMLDivElement>(null)

  const shown = open && branches.length > 0
  useLayoutEffect(() => {
    const el = box.current
    if (!el || !shown) return
    const observer = new ResizeObserver(() => setViewHeight(el.clientHeight))
    observer.observe(el)
    return () => observer.disconnect()
  }, [shown])

  // Keep the current branch point visible inside the list (without scrolling the page).
  useEffect(() => {
    const el = box.current
    if (!el || !current) return
    const i = rows.findIndex((r) => r.kind === 'item' && r.node === current)
    if (i < 0) return
    const top = i * ROW
    if (top < el.scrollTop + ROW) el.scrollTop = Math.max(0, top - 2 * ROW)
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + 2 * ROW - el.clientHeight
  }, [current, rows, open])

  if (!branches.length) return null

  const first = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN)
  const last = Math.min(rows.length, Math.ceil((scrollTop + viewHeight) / ROW) + OVERSCAN)

  return (
    <section className="card outline">
      <div className="outline-top">
        <button className="outline-head" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
          <span>
            Positions <span className="muted">({branches.length.toLocaleString()})</span>
          </span>
        </button>
        {branches.some((b) => !b.reviewed) && (
          <button className="link small outline-next" onClick={onNextUnreviewed} title="Next unreviewed position (Shift+N)">
            Next unreviewed →
          </button>
        )}
      </div>
      {open && (
        <div className="ol-scroll" ref={box} onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}>
          <ol style={{ height: rows.length * ROW }}>
            {rows.slice(first, last).map((row, k) => {
              const top = (first + k) * ROW
              if (row.kind === 'head') {
                return (
                  <li key={row.key} className="ol-row ol-group" style={{ top }}>
                    {row.label}
                  </li>
                )
              }
              const { node } = row
              const kept = keptMoves(node).length
              return (
                <li key={row.key} className="ol-row" style={{ top }}>
                  <button
                    className={`ol-item${node === current ? ' current' : ''}${kept === 0 ? ' empty' : ''}`}
                    style={{ paddingLeft: `${0.5 + Math.min(row.indent, 8) * 0.85}rem` }}
                    onClick={() => onJump(node)}
                    aria-current={node === current ? 'step' : undefined}
                    title={arrival(rep, node) ? lineText(routeTo(rep, node)) : 'Starting position'}
                  >
                    <span className={`dot${node.reviewed ? ' done' : ''}`} aria-label={node.reviewed ? 'viewed' : 'not viewed'} />
                    <span className="ol-label">{label(rep, node, row.above)}</span>
                    <span className={`ol-count${kept === 1 ? ' single' : ''}`} title={`${kept} of ${node.moves.length} moves kept`}>
                      {kept}/{node.moves.length}
                    </span>
                  </button>
                </li>
              )
            })}
          </ol>
        </div>
      )}
    </section>
  )
}
