import { useEffect, useEffectEvent, useMemo, useReducer, useRef, useState } from 'react'
import type { LoadedDoc } from '../doc'
import { analysis, engineChoice, targetOf, useAnalysis } from '../engine/analysis'
import { exportPgn, reducedFileName } from '../export'
import { sendToPractice } from '../pages/actions'
import type { Color } from '../pgn/types'
import { loadPrefs, savePrefs } from '../prefs'
import {
  arrival,
  chapterSurvival,
  isLive,
  markChanged,
  orderRank,
  routeTo,
  setMove,
  totals,
  visibleBranches,
  type Order,
  type PNode,
  type Repertoire,
  type RNode,
  type SideFilter,
} from '../repertoire'
import { saveReduceState, store, type ReduceState } from '../storage/slots'
import { Board, type BoardArrow } from './Board'
import { BranchPanel } from './BranchPanel'
import { Footer } from './Chrome'
import { ask } from './dialogs'
import { DonePanel } from './DonePanel'
import { DownloadDialog } from './DownloadDialog'
import { moveText, repertoireName, sideName } from './format'
import { Logo } from './Logo'
import { Outline } from './Outline'
import { Warnings } from './Warnings'

export interface ReviewPosition {
  /** Id of the position (branch point) on screen. */
  currentId: number | null
  filter: SideFilter
  order?: Order
  atEnd: boolean
}

interface Props {
  doc: LoadedDoc
  /** The side of the slot: the board is shown from it, and "your moves" are its moves. */
  color: Color
  initial: ReviewPosition | null
  onBack(): void
}

interface UndoEntry {
  /** Position where the change was made; undo returns there. */
  at: number
  /** Previous switch of every tree node the change touched. */
  changes: { id: number; enabled: boolean }[]
}

const FILTERS: { id: SideFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'mine', label: 'My moves' },
  { id: 'theirs', label: 'Opponent’s moves' },
]

const ORDERS: { id: Order; label: string }[] = [
  { id: 'depth', label: 'By depth' },
  { id: 'line', label: 'Line by line' },
]

function startId(rep: Repertoire, initial: ReviewPosition | null, color: Color, order: Order): number | null {
  const saved = initial?.currentId != null ? rep.positions[initial.currentId] : undefined
  if (saved && saved.moves.length > 1 && isLive(rep, saved)) return saved.id
  return visibleBranches(rep, initial?.filter ?? 'all', color, order)[0]?.id ?? null
}

export function ReviewScreen({ doc, color, initial, onBack }: Props) {
  const rep = doc.rep
  const [version, bump] = useReducer((v: number) => v + 1, 0)
  const [filter, setFilter] = useState<SideFilter>(initial?.filter ?? 'all')
  const [order, setOrder] = useState<Order>(() => initial?.order ?? loadPrefs().order)
  const [currentId, setCurrentId] = useState<number | null>(() => startId(rep, initial, color, order))
  const [atEnd, setAtEnd] = useState(initial?.atEnd ?? false)
  const [hoverChild, setHoverChild] = useState<number | null>(null)
  const [preview, setPreview] = useState<RNode | null>(null)
  const [downloadOpen, setDownloadOpen] = useState(false)
  const [autosave, setAutosave] = useState(true)
  const undoStack = useRef<UndoEntry[]>([])

  // Switches are changed in place; `version` invalidates everything derived from them.
  const branches = useMemo(() => visibleBranches(rep, filter, color, order), [rep, filter, color, order, version])
  /** Place of a position in the current review order (-1 when it can't be reached). */
  const keyOf = (p: PNode | null) => (p ? orderRank(rep, p, order) : -1)
  const stats = useMemo(() => totals(rep), [rep, version])
  const keptChapters = useMemo(
    () => (rep.games.length > 1 ? chapterSurvival(rep).filter(Boolean).length : 1),
    [rep, version],
  )

  const current = currentId != null ? rep.positions[currentId] : null
  const index = current ? branches.indexOf(current) : -1
  const reviewed = branches.filter((b) => b.reviewed).length
  const unreviewed = branches.length - reviewed

  // Stockfish: analyse the branch point on screen, then the next few in the background.
  const engine = useAnalysis()
  useEffect(() => {
    if (atEnd || !current) {
      analysis.focus([])
      return
    }
    const i = branches.indexOf(current)
    const at = orderRank(rep, current, order)
    const upcoming = i >= 0 ? branches.slice(i + 1, i + 4) : branches.filter((b) => orderRank(rep, b, order) > at).slice(0, 3)
    analysis.focus([current, ...upcoming].map(targetOf))
  }, [rep, current, atEnd, branches, order])
  useEffect(() => () => analysis.focus([]), [])

  // Visiting a branch point counts as reviewing it.
  useEffect(() => {
    if (current && !atEnd && !current.reviewed) {
      current.reviewed = true
      bump()
    }
  }, [current, atEnd])

  // Autosave the review after every change (the file itself was saved when it was added).
  // A change not written yet is written when the page is hidden or left.
  const pending = useRef<ReduceState | null>(null)
  const flush = useEffectEvent(() => {
    const s = pending.current
    if (!s) return
    pending.current = null
    saveReduceState(store(), doc.slot, s).then(
      () => setAutosave(true),
      () => setAutosave(false),
    )
  })
  useEffect(() => {
    const all = visibleBranches(rep, 'all', color)
    pending.current = {
      format: 2,
      hash: doc.hash,
      nodeCount: rep.nodes.length,
      filter,
      order,
      currentId,
      atEnd,
      disabled: rep.nodes.filter((n) => !n.enabled).map((n) => n.id),
      reviewed: rep.positions.filter((p) => p.reviewed).map((p) => p.id),
      savedAt: Date.now(),
      summary: {
        reviewed: all.filter((b) => b.reviewed).length,
        branches: all.length,
        lines: totals(rep).lines,
        originalLines: rep.original.lines,
      },
    }
    const t = setTimeout(() => flush(), 300)
    return () => clearTimeout(t)
  }, [doc, rep, version, color, filter, order, currentId, atEnd])
  useEffect(() => {
    const onHide = () => document.visibilityState === 'hidden' && flush()
    document.addEventListener('visibilitychange', onHide)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      flush()
    }
  }, [])

  /** Sends the reduced repertoire to Practice (for the same side). */
  const practice = (text?: string) => {
    const name = reducedFileName(doc.fileName)
    const out = text ?? exportPgn(rep, { mode: 'chapters', comments: true, nags: true }, exportTitle(doc.fileName)).text
    void sendToPractice(doc.slot, out, name).catch((e: Error) => {
      void ask({
        title: 'Couldn’t save a practice copy',
        body: <p>{e.message}</p>,
        choices: [{ id: 'ok', label: 'OK', kind: 'primary' }],
      })
    })
  }

  // ---- navigation -------------------------------------------------------------------

  const go = (p: PNode | null | undefined) => {
    setPreview(null)
    setHoverChild(null)
    if (!p) return
    setCurrentId(p.id)
    setAtEnd(false)
  }

  const goNext = () => {
    if (atEnd) return
    const at = keyOf(current)
    const next = branches.find((b) => keyOf(b) > at)
    if (next) go(next)
    else {
      setPreview(null)
      setAtEnd(true)
    }
  }

  const goPrev = () => {
    if (atEnd) {
      setAtEnd(false)
      if (!current || !branches.includes(current)) go(branches[branches.length - 1])
      return
    }
    const at = current && keyOf(current) >= 0 ? keyOf(current) : Infinity
    for (let i = branches.length - 1; i >= 0; i--) {
      if (keyOf(branches[i]) < at) {
        go(branches[i])
        return
      }
    }
  }

  const goNextUnreviewed = () => {
    const at = atEnd ? -1 : keyOf(current)
    go(branches.find((b) => !b.reviewed && keyOf(b) > at) ?? branches.find((b) => !b.reviewed))
  }

  /** After the filter or side changes, stay put if possible, else move to the nearest match. */
  const refocus = (list: PNode[]) => {
    if (atEnd || (current && list.includes(current))) return
    go(list.find((b) => keyOf(b) > keyOf(current)) ?? list[list.length - 1])
  }

  const changeFilter = (f: SideFilter) => {
    setFilter(f)
    refocus(visibleBranches(rep, f, color, order))
  }

  const changeOrder = (o: Order) => {
    setOrder(o)
    savePrefs({ order: o })
  }

  // ---- editing ----------------------------------------------------------------------

  /** Switches moves at a position (for every move order reaching it) and records it for undo. */
  const apply = (at: PNode, updates: [RNode, boolean][]) => {
    const changes: UndoEntry['changes'] = []
    for (const [m, on] of updates) for (const c of setMove(rep, m, on)) changes.push({ id: c.node.id, enabled: c.was })
    if (!changes.length) return
    undoStack.current.push({ at: at.id, changes })
    if (undoStack.current.length > 500) undoStack.current.shift()
    bump()
  }

  const toggle = (c: RNode) => current && apply(current, [[c, !c.enabled]])
  const keepOnly = (c: RNode) => current && apply(current, current.moves.map((x): [RNode, boolean] => [x, x === c]))
  const setAll = (on: boolean) => current && apply(current, current.moves.map((x): [RNode, boolean] => [x, on]))

  const undo = () => {
    const entry = undoStack.current.pop()
    if (!entry) return
    for (const c of entry.changes) rep.nodes[c.id].enabled = c.enabled
    markChanged(rep)
    bump()
    const at = rep.positions[entry.at]
    if (at.moves.length > 1 && isLive(rep, at)) go(at)
  }

  const restoreAll = () => {
    const off = rep.nodes.filter((n) => !n.enabled)
    if (!off.length) return
    for (const n of off) n.enabled = true
    markChanged(rep)
    undoStack.current.push({ at: (current ?? rep.roots[0].pos).id, changes: off.map((n) => ({ id: n.id, enabled: false })) })
    bump()
  }

  // ---- keyboard ---------------------------------------------------------------------

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (downloadOpen) return
    const t = e.target as HTMLElement | null
    if (t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable)) return
    if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      undo()
      return
    }
    if (e.metaKey || e.ctrlKey || e.altKey) return
    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(e.code)
    if (digit) {
      const c = !atEnd && current ? current.moves[Number(digit[1]) - 1] : undefined
      if (c) {
        e.preventDefault()
        if (e.shiftKey) keepOnly(c)
        else toggle(c)
      }
      return
    }
    switch (e.key) {
      case 'ArrowRight':
        e.preventDefault()
        goNext()
        break
      case 'ArrowLeft':
        e.preventDefault()
        goPrev()
        break
      case 'n':
      case 'N':
        goNextUnreviewed()
        break
      case 'a':
      case 'A':
        if (!atEnd) setAll(true)
        break
      case 'u':
      case 'U':
        undo()
        break
    }
  })
  useEffect(() => {
    const handler = (e: KeyboardEvent) => onKey(e)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  // ---- board ------------------------------------------------------------------------

  const here = current ?? rep.roots[0].pos
  const came = arrival(rep, here)
  const route = routeTo(rep, here)
  const shown = preview ?? came
  const arrows: BoardArrow[] =
    !preview && current && !atEnd
      ? current.moves
          .filter((c) => c.from)
          .map((c) => ({ key: c.id, from: c.from, to: c.to, tone: c.enabled ? 'keep' : 'drop', focus: hoverChild === c.id }))
      : []
  // Stockfish's own favourite, when it is not one of the file's moves.
  const choice = !preview && current && !atEnd && engine.enabled ? engineChoice(current) : null
  if (choice) arrows.push({ key: 'engine', from: choice.uci.slice(0, 2), to: choice.uci.slice(2, 4), tone: 'engine' })
  const canPrev = atEnd ? branches.length > 0 : branches.some((b) => keyOf(b) < keyOf(current))
  const disabledCount = rep.nodes.length - rep.nodes.filter((n) => n.enabled).length

  return (
    <div className="review">
      <header className="topbar">
        <button className="brand small" onClick={onBack} title="Back to your repertoires">
          <Logo size={24} />
          <span>OpenUp</span>
        </button>
        <span className="file-chip" title={doc.fileName}>
          {repertoireName(doc.fileName)}
        </span>
        <span className="side-chip" title={`Board viewed from ${sideName(color)}’s side`}>
          <svg viewBox="0 0 40 40" width="18" height="18" aria-hidden="true">
            <use href={`#op-${color}k`} />
          </svg>
          {sideName(color)}
        </span>
        <div className="stats" aria-label="Lines and moves kept">
          <Stat now={stats.lines} was={rep.original.lines} label="lines" />
          <Stat now={stats.moves} was={rep.original.moves} label="moves" />
          {rep.games.length > 1 && <Stat now={keptChapters} was={rep.games.length} label="chapters" />}
        </div>
        <div className="top-actions">
          <button
            className="btn ghost"
            onClick={undo}
            disabled={!undoStack.current.length}
            title="Undo the last change (U or Ctrl/⌘+Z)"
          >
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
          </button>
          <button className="btn primary" onClick={() => setDownloadOpen(true)}>
            Download PGN
          </button>
        </div>
      </header>

      <main className="review-main">
        <section className="board-col">
          <div className="board-wrap">
            <Board
              fen={preview ? preview.fen : here.fen}
              orientation={color}
              lastMove={shown?.from ? { from: shown.from, to: shown.to } : null}
              arrows={arrows}
              check={/[+#]$/.test(shown?.san ?? '')}
              label={preview ? `Position after ${moveText(preview)}` : 'Current position'}
            />
          </div>
          <PathBar rep={rep} route={route} preview={preview} onPreview={setPreview} onJump={go} />
          {!autosave && <p className="warn">Couldn’t save your edits. Download the PGN before leaving.</p>}
          <Warnings warnings={doc.warnings} />
        </section>

        <section className="panel-col">
          <div className="card nav">
            <div className="nav-top">
              <div className="nav-pos" aria-live="polite">
                {atEnd ? (
                  'Summary'
                ) : index >= 0 ? (
                  <>
                    Position <strong>{index + 1}</strong> / {branches.length}
                  </>
                ) : branches.length ? (
                  'Position'
                ) : (
                  'No alternatives'
                )}
              </div>
              <div className="nav-btns">
                <button className="btn" onClick={goPrev} disabled={!canPrev} title="Previous position (←)">
                  ← Prev
                </button>
                <button className="btn primary" onClick={goNext} disabled={atEnd || !current} title="Next position (→)">
                  Next →
                </button>
              </div>
            </div>
            <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={branches.length} aria-valuenow={reviewed}>
              <div style={{ width: `${branches.length ? (reviewed / branches.length) * 100 : 100}%` }} />
            </div>
            {branches.length > 0 && (
              <div className="nav-bottom">
                <span className="muted">{reviewed} reviewed</span>
                {unreviewed > 0 && (
                  <button className="link" onClick={goNextUnreviewed} title="Next unreviewed position (N)">
                    Next unreviewed ({unreviewed})
                  </button>
                )}
              </div>
            )}
            <div className="nav-options">
              <div className="segmented" role="radiogroup" aria-label="Filter by side">
                {FILTERS.map((f) => (
                  <button key={f.id} role="radio" aria-checked={filter === f.id} onClick={() => changeFilter(f.id)}>
                    {f.label}
                  </button>
                ))}
              </div>
              <div className="segmented" role="radiogroup" aria-label="Review order">
                {ORDERS.map((o) => (
                  <button
                    key={o.id}
                    role="radio"
                    aria-checked={order === o.id}
                    onClick={() => changeOrder(o.id)}
                    title={
                      o.id === 'depth'
                        ? 'Review earlier moves first across all lines'
                        : 'Finish one line before starting the next'
                    }
                  >
                    {o.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {atEnd ? (
            <DonePanel
              rep={rep}
              color={color}
              version={version}
              unreviewed={unreviewed}
              onDownload={() => setDownloadOpen(true)}
              onPractice={() => practice()}
              onRestart={() => go(branches[0])}
              onNextUnreviewed={goNextUnreviewed}
              onJump={go}
            />
          ) : current && branches.length ? (
            <BranchPanel
              rep={rep}
              node={current}
              color={color}
              version={version}
              hoverChild={hoverChild}
              onHoverChild={setHoverChild}
              onPreview={setPreview}
              onToggle={toggle}
              onOnly={keepOnly}
              onAll={setAll}
            />
          ) : filter !== 'all' ? (
            <div className="card empty">
              <button className="link" onClick={() => changeFilter('all')}>
                Show both sides
              </button>
            </div>
          ) : null}

          <Outline rep={rep} branches={branches} current={atEnd ? null : current} color={color} order={order} onJump={go} />

          {disabledCount > 0 && (
            <div className="shortcuts muted">
              <button className="link" onClick={restoreAll}>
                Restore all lines
              </button>
            </div>
          )}
        </section>
      </main>
      <Footer />
      {downloadOpen && (
        <DownloadDialog
          rep={rep}
          fileName={doc.fileName}
          title={exportTitle(doc.fileName)}
          onPractice={practice}
          onClose={() => setDownloadOpen(false)}
        />
      )}
    </div>
  )
}

/** Event name of the merged game in the download. */
function exportTitle(fileName: string): string {
  return `${fileName.replace(/\.pgn$/i, '')} (reduced)`
}

function Stat({ now, was, label }: { now: number; was: number; label: string }) {
  return (
    <span className={`stat${now < was ? ' reduced' : ''}`}>
      <strong>{now.toLocaleString()}</strong>
      <span className="muted">
        {' '}
        / {was.toLocaleString()} {label}
      </span>
    </span>
  )
}

function PathBar({
  rep,
  route,
  preview,
  onPreview,
  onJump,
}: {
  rep: Repertoire
  route: RNode[]
  preview: RNode | null
  onPreview(n: RNode | null): void
  onJump(p: PNode): void
}) {
  return (
    <div className="pathbar" aria-label="Moves leading to this position">
      {route.length === 0 && <span className="muted">Starting position</span>}
      {route.map((m, i) => {
        const last = i === route.length - 1
        const text = moveText(m, i === 0)
        const cls = `pm${last ? ' here' : ''}${m === preview ? ' previewing' : ''}`
        const hover = {
          onMouseEnter: () => onPreview(last ? null : m),
          onMouseLeave: () => onPreview(null),
        }
        if (!last && m.pos.moves.length > 1 && isLive(rep, m.pos)) {
          return (
            <button key={m.id} className={`${cls} jump`} {...hover} onClick={() => onJump(m.pos)} title="Review this position">
              {text}
            </button>
          )
        }
        return (
          <span key={m.id} className={cls} {...hover}>
            {text}
          </span>
        )
      })}
    </div>
  )
}
