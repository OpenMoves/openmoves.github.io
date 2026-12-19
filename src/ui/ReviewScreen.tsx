import { Button, SegmentedControl } from '@mantine/core'
import { useEffect, useEffectEvent, useMemo, useReducer, useRef, useState } from 'react'
import { arrow, TrainingBoard } from '../board/TrainingBoard'
import type { LoadedDoc } from '../doc'
import { analysis, targetOf, uciOf, useAnalysis } from '../engine/analysis'
import { setEvaluation, useEvaluationSwitch } from '../engine/evaluation'
import { commitReduction, reductionState } from '../pages/actions'
import type { Color } from '../pgn/types'
import { loadPrefs, savePrefs } from '../prefs'
import {
  arrival,
  decisions,
  DEFAULT_FILTER,
  isDecided,
  isLive,
  markChanged,
  orderRank,
  positionComments,
  routeTo,
  reductionProgress,
  setDepth,
  setMove,
  similarDecisions,
  switchesDiffer,
  totals,
  visibleBranches,
  type Order,
  type PNode,
  type Repertoire,
  type RNode,
  type SideFilter,
} from '../repertoire'
import { sameStoredValue } from '../storage/kv'
import { whenLeaving } from './whenLeaving'
import { RepertoireChangedError, saveReduceState, store, type ReduceState } from '../storage/slots'
import { BoardPanel, EvalFrame } from './Evaluation'
import { BranchPanel, SimilarBox } from './BranchPanel'
import { useStickyHeight, useWideLayout } from './boardColumns'
import { AppHeader, Footer } from './Chrome'
import { ask } from './dialogs'
import { DonePanel } from './DonePanel'
import { DownloadDialog } from './DownloadDialog'
import { moveText, repertoireName, sideName } from './format'
import { LineNav, lineSteps } from './LineNav'
import { MaxDepth } from './MaxDepth'
import { moveArrows } from './moveArrows'
import { Outline } from './Outline'
import { PositionNav } from './PositionNav'
import { ProgressBar } from './ProgressBar'
import { ProgressCounts } from './ProgressCounts'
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
}

interface UndoEntry {
  /** Position where the change was made; undo returns there. */
  at: number
  /** Previous switch of every tree node the change touched. */
  changes: { id: number; enabled: boolean }[]
  /** Ids of the positions where moves were already chosen. */
  decided: number[]
  depth: Repertoire['depth']
  /** Made with the depth slider: the next change there replaces it, so one drag is one undo. */
  slider?: boolean
}

const FILTERS: { value: SideFilter; label: string }[] = [
  { value: 'mine', label: 'My moves' },
  { value: 'theirs', label: 'Opponent’s moves' },
  { value: 'all', label: 'All' },
]

const ORDERS: { value: Order; label: string }[] = [
  { value: 'depth', label: 'By depth' },
  { value: 'line', label: 'Line by line' },
]

function startId(rep: Repertoire, initial: ReviewPosition | null, color: Color, order: Order): number | null {
  const list = visibleBranches(rep, initial?.filter ?? DEFAULT_FILTER, color, order)
  return (list.find(p => p.id === initial?.currentId) ?? list[0])?.id ?? null
}

/** A playable line must reach our first turn without passing through a null move. */
function hasPracticeMove(rep: Repertoire, color: Color): boolean {
  const playable = (m: RNode) => m.enabled && !!m.from
  return rep.roots.some((root) =>
    root.pos.moves.some((m) => playable(m) && (m.color === color || m.pos.moves.some(playable))),
  )
}

export function ReviewScreen({ doc, color, initial }: Props) {
  const rep = doc.rep
  const [version, bump] = useReducer((v: number) => v + 1, 0)
  const [filter, setFilter] = useState<SideFilter>(initial?.filter ?? DEFAULT_FILTER)
  const [order, setOrder] = useState<Order>(() => initial?.order ?? loadPrefs().order)
  const [currentId, setCurrentId] = useState<number | null>(() => startId(rep, initial, color, order))
  const [atEnd, setAtEnd] = useState(!!initial?.atEnd && rep.original.branches > 0)
  const [hoverChild, setHoverChild] = useState<number | null>(null)
  const [preview, setPreview] = useState<RNode | null>(null)
  const [downloadOpen, setDownloadOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [autosave, setAutosave] = useState(true)
  /** Another tab replaced or removed this file. Saving here can't succeed. */
  const [conflict, setConflict] = useState('')
  const undoStack = useRef<UndoEntry[]>([])
  /** The question before leaving is open, or was answered with Leave (or the page is being saved). */
  const asking = useRef(false)
  const going = useRef(false)
  // The review as this page last read or saved it. An autosave changes only the switches
  // and reviewed positions edited here since then, so edits saved by another tab stay.
  const [opened] = useState(() => reductionState(doc, initial))
  const reviewBase = useRef(opened)

  // Switches are changed in place; `version` invalidates everything derived from them.
  const branches = useMemo(() => visibleBranches(rep, filter, color, order), [rep, filter, color, order, version])
  /** Place of a position in the current review order (-1 when it can't be reached). */
  const keyOf = (p: PNode | null) => (p ? orderRank(rep, p, order) : -1)
  const stats = useMemo(() => totals(rep), [rep, version])
  const saveLabel = doc.study ? 'Save to my repertoire' : 'Add to my repertoire'
  const practiceIssue = !stats.moves
    ? 'No moves kept. Switch a move back on to study.'
    : !hasPracticeMove(rep, color)
      ? `No playable moves for ${sideName(color)} in these lines.`
      : null

  const current = currentId != null ? rep.positions[currentId] : null
  const index = current ? branches.indexOf(current) : -1
  const next = index >= 0 ? branches[index + 1] : branches.find((b) => keyOf(b) > keyOf(current))
  const reviewed = branches.filter((b) => b.reviewed).length
  const unreviewed = branches.length - reviewed
  const progress = useMemo(() => reductionProgress(rep, color), [rep, color, version])

  // Stockfish, while the Evaluation is on: the branch point on screen, then the next few in the
  // background.
  useAnalysis()
  const evaluation = useEvaluationSwitch('reduce')
  useEffect(() => {
    if (!evaluation || atEnd || !current) {
      analysis.focus([])
      return
    }
    const i = branches.indexOf(current)
    const at = orderRank(rep, current, order)
    const upcoming = i >= 0 ? branches.slice(i + 1, i + 4) : branches.filter((b) => orderRank(rep, b, order) > at).slice(0, 3)
    analysis.focus([current, ...upcoming].map(targetOf))
  }, [evaluation, rep, current, atEnd, branches, order])
  useEffect(() => () => {
    analysis.focus([])
    // Reduce always opens with it on.
    setEvaluation('reduce', true)
  }, [])

  // Visiting a branch point counts as reviewing it.
  useEffect(() => {
    if (current && !atEnd && !current.reviewed) {
      current.reviewed = true
      bump()
    }
  }, [current, atEnd])

  // Autosave the review after every change (the file itself was saved when it was added). For one
  // in Study this is a draft: it takes effect there only with a successful, explicit save.
  // A change not written yet is written when the page is hidden or left.
  const pending = useRef<ReduceState | null>(null)
  const saved = useRef<Promise<unknown>>(Promise.resolve())

  /** Shows what another tab saved, keeping every edit made here after `sent`. */
  function adopt(sent: ReduceState, stored: ReduceState) {
    const sentOff = new Set(sent.disabled)
    const storedOff = new Set(stored.disabled)
    let changed = false
    for (const id of new Set([...sent.disabled, ...stored.disabled])) {
      const node = rep.nodes[id]
      if (!node || sentOff.has(id) === storedOff.has(id)) continue
      node.enabled = !storedOff.has(id)
      changed = true
    }
    if (!sameStoredValue(sent.depth, stored.depth)) {
      rep.depth = stored.depth ? { max: stored.depth.max, cut: new Set(stored.depth.cut.map((id) => rep.nodes[id])) } : null
      changed = true
    }
    if (changed) markChanged(rep)
    for (const mark of ['reviewed', 'decided'] as const) {
      const before = new Set(sent[mark])
      const now = new Set(stored[mark])
      for (const id of new Set([...before, ...now])) {
        const position = rep.positions[id]
        if (!position || before.has(id) === now.has(id)) continue
        position[mark] = now.has(id)
        changed = true
      }
    }
    if (changed) bump()
  }

  const flush = useEffectEvent(() => {
    const s = pending.current
    if (!s) return
    pending.current = null
    // One save at a time, each merged against what the previous one stored.
    saved.current = saved.current.then(async () => {
      const result = await saveReduceState(store(), doc.slot, s, reviewBase.current, doc.study?.hash)
      reviewBase.current = result.state
      if (result.merged) adopt(s, result.state)
      setAutosave(true)
    }).catch((error: unknown) => {
      setAutosave(false)
      if (error instanceof RepertoireChangedError) setConflict(error.message)
    })
  })
  useEffect(() => {
    pending.current = reductionState(doc, { filter, order, currentId, atEnd })
    const t = setTimeout(() => flush(), 300)
    return () => clearTimeout(t)
  }, [doc, rep, version, color, filter, order, currentId, atEnd])
  useEffect(() => whenLeaving(() => flush()), [])

  /** Sends the reduced repertoire to Practice (for the same side). */
  const practice = async (text?: string, mode?: 'chapters' | 'merged') => {
    if (saving || practiceIssue) return
    const here = location.hash
    going.current = true
    setSaving(true)
    setDownloadOpen(false)
    // This save has every change: an autosave after it would store them again.
    const unsent = pending.current
    pending.current = null
    try {
      await saved.current
      const state = reductionState(doc, { filter, order, currentId, atEnd })
      await commitReduction(doc, state, text, undefined, mode)
    } catch (e) {
      pending.current = unsent
      flush()
      void ask({
        title: 'Couldn’t save to Study',
        body: <p>{(e as Error).message}</p>,
        choices: [{ id: 'ok', label: 'OK', kind: 'primary' }],
      })
    } finally {
      going.current = location.hash !== here
      setSaving(false)
    }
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
    if (atEnd || !branches.length) return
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
    if (!list.length) {
      setCurrentId(null)
      setAtEnd(false)
      setPreview(null)
      setHoverChild(null)
      return
    }
    if (current && list.includes(current)) return
    go(list.find((b) => keyOf(b) > keyOf(current)) ?? list[list.length - 1])
  }

  const changeFilter = (f: SideFilter) => {
    if (f === filter) return
    setFilter(f)
    setAtEnd(false)
    refocus(visibleBranches(rep, f, color, order))
  }

  const changeOrder = (o: Order) => {
    setOrder(o)
    savePrefs({ order: o })
  }

  // ---- editing ----------------------------------------------------------------------

  const record = (at: PNode, changes: UndoEntry['changes'], depth = rep.depth, slider = false) => {
    undoStack.current.push({ at: at.id, changes, decided: rep.positions.filter((p) => p.decided).map((p) => p.id), depth, slider })
    if (undoStack.current.length > 500) undoStack.current.shift()
  }

  /** Switches moves at a position (for every move order reaching it) and records it for undo. */
  const apply = (at: PNode, updates: [RNode, boolean][]) => {
    const changes: UndoEntry['changes'] = []
    for (const [m, on] of updates) for (const c of setMove(rep, m, on)) changes.push({ id: c.node.id, enabled: c.was })
    if (!changes.length) return
    record(at, changes)
    at.decided = true
    bump()
  }

  const toggle = (c: RNode) => current && apply(current, [[c, !c.enabled]])
  const keepOnly = (c: RNode) => current && apply(current, current.moves.map((x): [RNode, boolean] => [x, x === c]))
  const setAll = (on: boolean) => current && apply(current, current.moves.map((x): [RNode, boolean] => [x, on]))
  /** A move made on the board: the first one is the only move kept, the next ones are kept too. */
  const play = (uci: string) => {
    const c = current?.moves.find((m) => uciOf(m) === uci)
    if (!current || !c) return
    if (!isDecided(current)) keepOnly(c)
    else if (!c.enabled) toggle(c)
  }

  const revert = (entry: UndoEntry) => {
    for (const c of entry.changes) rep.nodes[c.id].enabled = c.enabled
    const decided = new Set(entry.decided)
    for (const p of rep.positions) p.decided = decided.has(p.id)
    rep.depth = entry.depth
    markChanged(rep)
  }

  const undo = () => {
    const entry = undoStack.current.pop()
    if (!entry) return
    revert(entry)
    bump()
    const at = rep.positions[entry.at]
    if (at.moves.length > 1 && isLive(rep, at)) go(at)
  }

  /** Ends every line after this move number. */
  const changeDepth = (max: number | null) => {
    if (undoStack.current.at(-1)?.slider) revert(undoStack.current.pop()!)
    const { depth } = rep
    const was = rep.nodes.map((n) => n.enabled)
    setDepth(rep, max)
    const changes = rep.nodes.flatMap((n) => (n.enabled === was[n.id] ? [] : { id: n.id, enabled: was[n.id] }))
    if (changes.length) record(here, changes, depth, true)
    bump()
    const list = visibleBranches(rep, filter, color, order)
    if (atEnd || (current && list.includes(current))) return
    // Past the new depth: back to the last choice on the way here.
    const before = route.map((m) => m.parent!.pos).reverse().find((p) => list.includes(p))
    if (before) go(before)
    else refocus(list)
  }

  // ---- keyboard ---------------------------------------------------------------------

  const onKey = useEffectEvent((e: KeyboardEvent) => {
    if (downloadOpen || saving) return
    const t = e.target as HTMLElement | null
    // A switch keeps the focus after a click, and takes none of these keys itself.
    if (t && (t.matches('input:not([type=checkbox]), textarea, select') || t.isContentEditable)) return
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
      case 'n':
      case 'N':
        if (e.shiftKey) goNextUnreviewed()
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

  // ---- columns ----------------------------------------------------------------------

  // Your settled choices in positions that look like this one (only at your own moves, and only
  // moves you can also choose here), and the file's comments on it.
  const mine = !!current && current.turn === color
  const similar = useMemo(
    () => (current && mine ? similarDecisions(current, decisions(rep, color)) : [])
      .filter((d) => current?.moves.some((m) => m.from && uciOf(m) === uciOf(d.move))),
    // `version` changes whenever a move is switched on or off.
    [rep, current, color, mine, version],
  )
  const notes = useMemo(() => (current ? positionComments(current) : []), [current])
  const wide = useWideLayout()
  const leftCol = useRef<HTMLDivElement>(null)
  const boardCol = useRef<HTMLElement>(null)
  useStickyHeight(leftCol, wide)
  useStickyHeight(boardCol)

  // ---- board ------------------------------------------------------------------------

  const here = current ?? rep.roots[0].pos
  const came = arrival(rep, here)
  const route = routeTo(rep, here)
  const shown = preview ?? came
  /** The line's positions before this one: its start, then after each move. */
  const before = route.length ? [route[0].parent!, ...route.slice(0, -1)] : []
  const viewed = preview ? before.indexOf(preview) : -1
  const steps = lineSteps(viewed < 0 ? before.length : viewed, before.length, (to) => setPreview(before[to] ?? null))
  const boardFen = preview ? preview.fen : here.fen
  const showing = !atEnd && !!current && branches.length > 0
  const target = useMemo(() => targetOf(here), [here])
  // A similar position on the board shows the move you play there.
  const hovered = here.moves.find((m) => m.id === hoverChild)
  const there = preview && hovered && similar.find((d) => uciOf(d.move) === uciOf(hovered) && arrival(rep, d.pos) === preview)
  const arrows = !showing ? []
    : there ? [arrow(there.move, 'green')]
    : preview ? []
    : moveArrows(current, evaluation ? analysis.get(target) : undefined, hoverChild)
  const canPrev = atEnd ? branches.length > 0 : branches.some((b) => keyOf(b) < keyOf(current))
  const unsaved = !!doc.study && switchesDiffer(rep, doc.study.off)

  // Changes are saved here as you make them, but reach Study only when saved there. Ask before
  // leaving without that, or when they couldn't even be saved here.
  const lost = !autosave
  const keep = lost || unsaved
  async function leaving() {
    if (!keep) return true
    if (asking.current) return false
    asking.current = true
    const choice = await ask({
      title: unsaved ? 'Leave without saving to Study?' : 'Leave without saving?',
      body: (
        <p>
          {lost ? `${conflict || 'Couldn’t save your edits.'} Download the PGN first to keep them.`
            : 'Your changes are saved only here in Reduce, not in Study.'}
        </p>
      ),
      choices: [
        { id: 'stay', label: 'Stay', kind: 'ghost' },
        { id: 'leave', label: 'Leave', ...(lost && { kind: 'danger' as const }) },
        ...(unsaved && !lost && !practiceIssue ? [{ id: 'save', label: saveLabel, kind: 'primary' as const }] : []),
      ],
    })
    asking.current = false
    going.current = choice === 'leave'
    if (choice === 'save') void practice()
    return choice === 'leave'
  }
  // The browser's Back: return to this page's address, before the router sees the change, and ask.
  const onBrowserBack = useEffectEvent((here: string) => {
    if (!keep || going.current || location.href === here) return
    history.pushState(null, '', here)
    void leaving().then((ok) => ok && history.back())
  })
  useEffect(() => {
    const here = location.href
    const handler = () => onBrowserBack(here)
    window.addEventListener('popstate', handler)
    return () => window.removeEventListener('popstate', handler)
  }, [])
  // Closing the tab: only the browser's own question is possible, so only when something would be lost.
  useEffect(() => {
    if (!lost) return
    const handler = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [lost])
  function follow(event: React.MouseEvent<HTMLAnchorElement>) {
    if (!keep || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    const href = event.currentTarget.href
    void leaving().then((ok) => ok && location.assign(href))
  }

  // Under the buttons that order and filter it in wide layouts, last in others.
  const outline = (
    <>
      {progress.fresh + progress.single + progress.multiple > 0 && (
        <section className="card drill-stats">
          <h2>Progress</h2>
          <ProgressCounts parts={[
            { n: progress.fresh, label: 'new', title: 'Not reviewed yet' },
            { n: progress.single, label: 'single', title: 'Reviewed, with one move kept or none', tone: 'learned' },
            { n: progress.multiple, label: 'multiple', title: 'Reviewed, with several moves kept', tone: 'several' },
          ]} />
        </section>
      )}
      {rep.original.lastMoveNo > 1 && (
        <section className="card">
          <MaxDepth value={rep.depth?.max ?? null} deepest={rep.original.lastMoveNo} onChange={changeDepth} />
        </section>
      )}
      <Outline rep={rep} branches={branches} current={atEnd ? null : current} order={order} onJump={go} />
    </>
  )
  const side = (
    <header className="setup-head reduce-side">
      <div className="setup-title">
        <h1 title={doc.fileName}>
          {repertoireName(doc.fileName)}
          {(unsaved || !doc.study) && <span className="unsaved" role="status"> (Unsaved)</span>}
        </h1>
      </div>
      {stats.branches > 1 && (
        <SegmentedControl aria-label="Review order" data={ORDERS} value={order} onChange={changeOrder} />
      )}
      {stats.branches > 0 && (
        <SegmentedControl fullWidth w="100%" aria-label="Filter by side" data={FILTERS} value={filter} onChange={changeFilter} />
      )}
    </header>
  )
  const nav = (
    <div className="nav">
      {branches.length > 0 ? (
        <>
          <PositionNav label={atEnd ? 'Summary' : index >= 0 ? `Position ${index + 1} of ${branches.length}` : 'Position'}
            suspended={downloadOpen || saving} onPrev={canPrev ? goPrev : undefined} onNext={atEnd || !current ? undefined : goNext} />
          <ProgressBar label="Positions viewed" value={reviewed} max={branches.length} />
        </>
      ) : <strong aria-live="polite">{stats.branches ? 'No alternatives for this side' : 'No alternatives'}</strong>}
      {!atEnd && unreviewed > 0 && (!next || next.reviewed) && (
        <button className="link small" onClick={goNextUnreviewed} title="Next unreviewed position (Shift+N)">
          Next unreviewed ({unreviewed})
        </button>
      )}
      {practiceIssue && <div className="warn" role="alert">{practiceIssue}</div>}
    </div>
  )

  return (
    <div className="review" inert={saving} aria-busy={saving}>
      <AppHeader page="reduce" onNavigate={follow}>
        <div className="top-actions">
          <Button size="sm" onClick={() => setDownloadOpen(true)}>
            Download PGN
          </Button>
          <Button size="sm" variant={doc.study && !unsaved ? 'default' : 'filled'} disabled={!!practiceIssue || saving} onClick={() => practice()}>
            {saving ? 'Saving…' : saveLabel}
          </Button>
        </div>
      </AppHeader>
      <main className="review-main">
        {wide ? (
          <div className="reduce-left" ref={leftCol}>
            {side}
            {outline}
          </div>
        ) : side}

        <section className="board-col" ref={boardCol}>
          <div className="board-wrap">
            <EvalFrame area="reduce" fen={boardFen} orientation={color}>
              <TrainingBoard
                key={here.id}
                label={!preview ? 'Current position' : preview.parent ? `Position after ${moveText(preview)}` : 'Starting position'}
                color={color}
                fen={boardFen}
                last={shown?.from ? { from: shown.from, to: shown.to } : undefined}
                playBoth
                choices={target.moves}
                enabled={showing && !preview}
                arrows={arrows}
                onPlay={(move) => play(move.lan)}
              />
            </EvalFrame>
          </div>
          <div className="line-row">
            <PathBar rep={rep} route={route} preview={preview} onPreview={setPreview} onJump={go} />
            <LineNav suspended={downloadOpen || saving} {...steps} />
          </div>
          {nav}
          {!autosave && <p className="warn">{conflict || 'Couldn’t save your edits.'} Download the PGN before leaving.</p>}
          <Warnings warnings={doc.warnings} />
        </section>

        <BoardPanel area="reduce" fen={boardFen}>
          {atEnd ? (
            <DonePanel
              rep={rep}
              color={color}
              version={version}
              unreviewed={unreviewed}
              onRestart={() => go(branches[0])}
              onNextUnreviewed={goNextUnreviewed}
              onJump={go}
            />
          ) : showing ? (
            <BranchPanel
              rep={rep}
              node={current}
              version={version}
              hoverChild={hoverChild}
              notes={notes}
              onHoverChild={setHoverChild}
              onPreview={setPreview}
              onToggle={toggle}
              onOnly={keepOnly}
              onAll={setAll}
              onUndo={undo}
              canUndo={undoStack.current.length > 0}
            />
          ) : null}
          {showing && similar.length > 0 && (
            <SimilarBox
              key={current.id}
              rep={rep}
              node={current}
              similar={similar}
              hoverChild={hoverChild}
              onHoverChild={setHoverChild}
              onPreview={setPreview}
              onUse={keepOnly}
            />
          )}
          {!wide && outline}
        </BoardPanel>
      </main>
      <Footer />
      {downloadOpen && (
        <DownloadDialog
          rep={rep}
          fileName={doc.fileName}
          title={exportTitle(doc.fileName)}
          onPractice={practice}
          practiceLabel={saveLabel}
          practiceIssue={practiceIssue}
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
