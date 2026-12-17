import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import type { Color } from '../pgn/types'
import { pathTo, sourceComments, type Repertoire, type RNode } from '../repertoire'
import type { PracticeSettings } from '../storage/slots'
import { Board } from '../ui/Board'
import { EvalFrame, EvalLine } from '../ui/Evaluation'
import { NextButton, plainKey } from '../ui/NextButton'
import { moveText, sideName, splitNags } from '../ui/format'

interface Cursor {
  chapter: number
  node: RNode
}

export type StudyView = 'explore' | Cursor

interface Props {
  view: StudyView
  rep: Repertoire
  color: Color
  settings: PracticeSettings
  onClose(): void
}

export function StudyDialog({ onClose, ...props }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    if (!el.open) el.showModal()
  }, [])

  return (
    <dialog
      ref={dialog}
      className="dialog study-dialog"
      onClose={onClose}
      aria-labelledby="study-title"
      onClick={(e) => {
        if (e.target === dialog.current) dialog.current.close()
      }}
    >
      <div className="dialog-inner">
        <header className="dialog-head">
          <h2 id="study-title">Explore lines</h2>
          <button className="btn ghost icon" onClick={() => dialog.current?.close()} aria-label="Close">
            ✕
          </button>
        </header>
        <ExploreLines {...props} />
      </div>
    </dialog>
  )
}

export function ExploreLines({ view, rep, color, settings }: Omit<Props, 'onClose'>) {
  const first = (chapter: number): Cursor => ({ chapter, node: rep.nodeOf.get(rep.games[chapter].root)! })
  const [cursor, setCursor] = useState(() =>
    view === 'explore' ? first(settings.chapters?.find((c) => rep.games[c]) ?? 0) : view,
  )
  return (
    <>
      {rep.games.length > 1 && (
        <div className="study-chapter">
          <select aria-label="Chapter" value={cursor.chapter} onChange={(e) => setCursor(first(Number(e.target.value)))}>
            {rep.titles.map((title, i) => (
              <option value={i} key={i}>{title}</option>
            ))}
          </select>
        </div>
      )}
      <Explorer key={cursor.chapter} initial={cursor} rep={rep} color={color} settings={settings} />
    </>
  )
}

function Explorer({ initial, rep, color, settings }: Pick<Props, 'rep' | 'color' | 'settings'> & { initial: Cursor }) {
  const { chapter } = initial
  const root = rep.games[chapter].root
  // Keep the chosen variation when stepping back and forward. Follow this
  // chapter's source nodes, not the merged position's continuation list.
  const [path, setPath] = useState(() => pathTo(initial.node))
  const [ply, setPly] = useState(path.length)
  const node = path[ply - 1] ?? rep.nodeOf.get(root)!
  const source = node.sources[node.chapters.indexOf(chapter)]
  const children = source.children.map((child) => rep.nodeOf.get(child)!)
  const next = path[ply] ?? children[0]
  const notes = sourceComments(source)
  const { quality, other } = splitNags(source.nags)
  const visit = (to: RNode) => {
    setPath(pathTo(to))
    setPly(to.ply)
  }
  const forward = () => {
    if (path[ply]) setPly(ply + 1)
    else if (next) visit(next)
  }
  const navigate = useEffectEvent((e: KeyboardEvent) => {
    if (!plainKey(e) || e.repeat) return
    const target = e.target instanceof HTMLElement ? e.target : null
    if (target?.isContentEditable || target?.closest('input, textarea, select, summary, .departure-groups, .review-filters, .checked-games')) return
    if (e.key === 'ArrowLeft') setPly(Math.max(0, ply - 1))
    else if (e.key === 'Home') setPly(0)
    else return
    e.preventDefault()
  })
  useEffect(() => {
    const handler = (e: KeyboardEvent) => navigate(e)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
  // Precompute jumps in chapter order once. Shared positions can appear
  // in more than one branch, each with its own notes.
  const nextNotes = useMemo(() => {
    const jumps = new Map<RNode, RNode>()
    const pending: RNode[] = []
    const stack = [root]
    while (stack.length) {
      const src = stack.pop()!
      const n = rep.nodeOf.get(src)!
      if (sourceComments(src).length) {
        for (const earlier of pending) jumps.set(earlier, n)
        pending.length = 0
      }
      pending.push(n)
      for (let i = src.children.length - 1; i >= 0; i--) stack.push(src.children[i])
    }
    return jumps
  }, [rep, root])
  const nextNote = nextNotes.get(node)
  const moves = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = moves.current
    if (el) el.scrollTop = el.scrollHeight
  }, [node])

  return (
    <div className="study-grid">
      <div>
        <EvalFrame area="analysis" fen={node.fen} orientation={color}>
          <Board
            fen={node.fen}
            orientation={color}
            coordinates={settings.coordinates}
            lastMove={settings.highlightLastMove === false ? null : node}
            check={/[+#]$/.test(node.san)}
            label={`${moveText(node)}, ${sideName(node.turn)} to move`}
          />
        </EvalFrame>
        <EvalLine area="analysis" fen={node.fen} />
        <div className="study-nav">
          <button className="btn small" disabled={!ply} onClick={() => setPly(0)}>
            Start
          </button>
          <button className="btn small" disabled={!ply} onClick={() => setPly(ply - 1)}>
            ← Back
          </button>
          <NextButton className="btn small" disabled={!next} onClick={forward} title="Next move">
            Next →
          </NextButton>
        </div>
      </div>
      <div className="study-panel">
        <div className="study-path" ref={moves}>
          {path.slice(0, ply).map((n, i) => (
            <button
              key={n.id}
              className="link"
              aria-current={n === node ? 'step' : undefined}
              onClick={() => setPly(i + 1)}
            >
              {moveText(n, i === 0)}
            </button>
          ))}
        </div>
        <div aria-live="polite" aria-atomic="true">
          <h3>
            {node.parent ? moveText(node) + quality : 'Starting position'} {other}
          </h3>
          {notes.length > 0 && (
            <div className="context" role="group" aria-label="PGN comments">
              {notes.map((text) => (
                <p key={text}>{text}</p>
              ))}
            </div>
          )}
        </div>
        {children.length ? (
          <div className="alt-sources">
            <span className="muted">{sideName(node.turn)} to move</span>
            {children.map((child) => (
              <button key={child.id} className="btn small" onClick={() => visit(child)}>
                {child.san}
              </button>
            ))}
          </div>
        ) : (
          <span className="muted">End of this line</span>
        )}
        {nextNote && (
          <button className="link" onClick={() => visit(nextNote)}>
            Next comment →
          </button>
        )}
      </div>
    </div>
  )
}
