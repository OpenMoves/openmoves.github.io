// The repertoire as a study, on the board of Learn and of Review's line viewer: every chapter's
// moves and variations with their comments, and any move of your own to try.

import { NativeSelect } from '@mantine/core'
import type { Move } from 'chess.js'
import { Fragment, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react'
import { START_FEN, turnOf, type Color, type MoveNode } from '../pgn/types'
import { loadPrefs, savePrefs } from '../prefs'
import { pathTo, positionKey, sourceComments, type PNode, type Repertoire, type RNode } from '../repertoire'
import type { PracticeSettings } from '../storage/slots'
import { TrainingBoard } from '../board/TrainingBoard'
import { EvalFrame, EvalLine } from '../ui/Evaluation'
import { plainKey, releaseFocus } from '../ui/NextButton'
import { PositionNav } from '../ui/PositionNav'
import { moveText, sideName, splitNags } from '../ui/format'
import { chapterMove } from './notes'
import { playFor } from './sound'
import { cardKey } from './srs'

/** A move you tried on the board. `pos`: the repertoire has the position it leads to. */
interface TriedMove extends Pick<RNode, 'san' | 'color' | 'moveNo' | 'from' | 'to' | 'fen'> {
  pos?: PNode
  sources?: undefined
}
type Step = RNode | TriedMove

/** A chapter, and a line in it from `start`, shown up to `ply`. */
interface Place {
  chapter: number
  start?: PNode
  steps: Step[]
  ply: number
}

const positionAt = ({ start, steps, ply }: Place) => (ply ? steps[ply - 1].pos : start)

/** The place as this chapter's PGN has it, with its comments and the moves that follow. */
function sourceAt(place: Place): MoveNode | undefined {
  const { chapter, steps, ply } = place
  const step = ply ? steps[ply - 1] : undefined
  const node = step?.sources ? chapterMove(step, chapter) ?? step
    : positionAt(place)?.occurrences.find((n) => n.chapters.includes(chapter))
  return node?.sources[Math.max(0, node.chapters.indexOf(chapter))]
}

export function placeAfter(place: Place, move: Move, rep: Repertoire): Place {
  const { steps, ply, chapter } = place
  if (steps[ply]?.san === move.san) return { ...place, ply: ply + 1 }
  const known = positionAt(place)?.moves.find((m) => m.san === move.san)
  const key = positionKey(move.after)
  const step: Step = known ?? {
    san: move.san, color: move.color, moveNo: Number(move.before.split(' ')[5]), from: move.from, to: move.to,
    fen: move.after, pos: rep.positions.find((p) => p.key === key),
  }
  return {
    ...place,
    chapter: known && !chapterMove(known, chapter) ? known.chapters[0] : chapter,
    steps: [...steps.slice(0, ply), step],
    ply: ply + 1,
  }
}

const cardOf = (move: RNode) => cardKey(move.parent!.pos, move)

/**
 * Looking around the repertoire from what a page shows, its home. `asked`: the page is waiting for
 * this move there, so coming back to that position returns to the question, and until the move is
 * `shown` nothing at that position is. The moves of the cards in `later` aren't shown either,
 * unless you are in their line.
 */
export function useExplore({ rep, chapter, start, steps, asked, later, settings }: {
  /** null: nothing to look around in. */
  rep: Repertoire | null
  chapter: number
  start?: PNode
  steps: Step[]
  asked?: { move: RNode; shown: boolean }
  later?: ReadonlySet<string>
  settings: PracticeSettings
}) {
  const [moved, setMoved] = useState<Place | null>(null)
  const home = steps.at(-1)?.pos ?? start
  const at: Place = moved ?? { chapter, start, steps, ply: steps.length }
  const here = positionAt(at)
  const looking = !!moved && !(asked && here === home)
  const source = sourceAt(at)
  const step = at.ply ? at.steps[at.ply - 1] : undefined

  const position = asked && !asked.shown ? home : null
  // As text, so that a step along the line doesn't draw the list of moves again.
  const seen = [...steps, ...at.steps, asked?.shown ? asked.move : undefined]
    .flatMap((s) => (s?.sources && later?.has(cardOf(s)) ? cardOf(s) : [])).join('\n')
  const hides = useMemo(() => {
    const shown = new Set(seen.split('\n'))
    return (move: RNode) => move.parent!.pos === position || (!!later?.has(cardOf(move)) && !shown.has(cardOf(move)))
  }, [position, later, seen])

  const following = rep ? at.steps[at.ply] ?? (source ? rep.nodeOf.get(source.children[0]) : here?.moves[0]) : undefined
  const next = following?.sources && hides(following) ? undefined : following
  const go = (ply: number) => setMoved({ ...at, ply })
  const back = at.ply ? () => go(at.ply - 1) : undefined
  const forward = next && (() => setMoved({ ...at, steps: at.steps[at.ply] ? at.steps : [...at.steps.slice(0, at.ply), next], ply: at.ply + 1 }))

  const navigate = useEffectEvent((e: KeyboardEvent) => {
    if (!rep || !plainKey(e) || e.repeat || document.querySelector('dialog[open]')) return
    const target = e.target instanceof HTMLElement ? e.target : null
    if (target?.isContentEditable || target?.closest('input, textarea, select, summary, .departure-groups, .review-filters, .checked-games')) return
    if (e.key === 'ArrowLeft') back?.()
    else if (e.key === 'Home' && at.ply) go(0)
    else return
    e.preventDefault()
  })
  useEffect(() => {
    const handler = (e: KeyboardEvent) => navigate(e)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])

  const { quality, other } = splitNags(source?.nags ?? [])
  const shown: Place = looking ? at : { chapter, start, steps, ply: steps.length }
  const comments = source ? sourceComments(source) : []
  const title = step ? `${moveText(step)}${quality} ${other}`.trim() : 'Starting position'
  const notes = (
    <>
      {comments.length > 0 && (
        <div className="context" role="group" aria-label="PGN comments" tabIndex={0}>
          {comments.map((text) => <p key={text}>{text}</p>)}
        </div>
      )}
      {step && !step.pos && <p className="muted">Not in your repertoire.</p>}
    </>
  )
  return {
    looking,
    /** Whether anything was looked at since the page showed this. */
    moved: !!moved,
    fen: step?.fen ?? at.start?.fen ?? START_FEN,
    last: step,
    title,
    notes,
    /** What Learn shows beside the board while you look around. */
    card: (
      <section className="card drill-task" aria-live="polite">
        <h1>{title}</h1>
        {notes}
      </section>
    ),
    nav: (label: ReactNode) => <PositionNav label={label} onPrev={back} onNext={forward} />,
    path: <MovePath steps={shown.steps} current={looking ? at.ply : undefined} onGo={rep ? (ply) => setMoved({ ...shown, ply }) : undefined} />,
    tree: rep && (
      <MoveTree rep={rep} chapter={at.chapter} current={source && rep.nodeOf.get(source)} hides={hides} onPick={setMoved} />
    ),
    play(move: Move) {
      playFor(settings, move.san)
      if (rep) setMoved(placeAfter(at, move, rep))
    },
    reset: () => setMoved(null),
  }
}

/** The moves that led here, each going back to its position. */
export function MovePath({ steps, current, onGo }: { steps: Step[]; current?: number; onGo?(ply: number): void }) {
  if (!steps.length) return 'Starting position'
  return steps.map((step, i) => (
    <Fragment key={i}>
      {i > 0 && ' '}
      <button type="button" className="move" disabled={!onGo} aria-current={i + 1 === current ? 'step' : undefined}
        onClick={(e) => {
          onGo?.(i + 1)
          releaseFocus(e.currentTarget)
        }}>
        {moveText(step, i === 0)}
      </button>
    </Fragment>
  ))
}

/** A move of the list. Null stands for the ones that aren't shown at a position: "?" in the rows. */
type Way = MoveNode | null

/**
 * One chapter's moves, laid out as Lichess does: the main line in numbered rows, White beside
 * Black, and under a row the other moves there. A move that `hides` hides ends its line.
 */
export function moveTree(rep: Repertoire, root: MoveNode, hides: (move: RNode) => boolean = () => false): ReactNode {
  const ways = (src: MoveNode): Way[] => src.children
    .map((c) => (hides(rep.nodeOf.get(c)!) ? null : c))
    .filter((way, i, all) => way || all.indexOf(null) === i)
  /** Whether a line is short and has no forks, so that it fits in brackets. */
  const isAside = (first: Way): boolean => {
    let at = first
    for (let i = 0; at && i < 6; i++) {
      const next = ways(at)
      if (next.length > 1) return false
      at = next[0] ?? null
    }
    return !at
  }
  const button = (way: Way, key: number, numbered: boolean) => {
    // After a move, "?" would mean that it is a mistake.
    if (!way) return <span key={key} className="muted">…</span>
    const node = rep.nodeOf.get(way)!
    return (
      <button key={key} type="button" className={`move${sourceComments(way).length ? ' noted' : ''}`} data-id={node.id} tabIndex={-1}>
        {numbered && <span className="no">{node.moveNo}{node.color === 'w' ? '.' : '…'}</span>}
        {node.san}{splitNags(way.nags).quality}
      </button>
    )
  }
  /** Another move and what follows it, in a row until it forks. Then each way on gets a row. */
  const side = (first: Way): ReactNode[] => {
    const out = [button(first, 0, true)]
    for (let at = first, resumed = false; at;) {
      const next = ways(at)
      const [main, other] = next
      if (main === undefined) break
      const aside = next.length === 2 && isAside(other)
      if (next.length > 1 && !aside) return [...out, <ul key={out.length}>{rows(next)}</ul>]
      out.push(button(main, out.length, resumed || rep.nodeOf.get(at)!.turn === 'w'))
      if (aside) out.push(<span key={out.length} className="aside">({side(other)})</span>)
      resumed = aside
      at = main
    }
    return out
  }
  const rows = (moves: Way[]) => moves.map((way, i) => <li key={i}>{side(way)}</li>)

  const out: ReactNode[] = []
  const add = (className: string, content: ReactNode) => out.push(<span key={out.length} className={className}>{content}</span>)
  // A new row starts with its number, and with a gap for White when Black moves first in it.
  for (let at: Way = root, newRow = true; at;) {
    const { fen, turn }: RNode = rep.nodeOf.get(at)!
    const [main, ...others]: Way[] = ways(at)
    if (main === undefined) break
    if (newRow || turn === 'w') add('no', fen.split(' ')[5])
    if (newRow && turn === 'b') add('gap', '…')
    if (main) out.push(button(main, out.length, false))
    else add('gap', '?')
    newRow = others.length > 0
    if (newRow) {
      if (turn === 'w') add('gap', '…')
      out.push(<ul key={out.length} className="fork">{rows(others)}</ul>)
    }
    at = main
  }
  return out
}

function MoveTree({ rep, chapter, current, hides, onPick }: {
  rep: Repertoire; chapter: number; current?: RNode; hides(move: RNode): boolean; onPick(place: Place): void
}) {
  const root = rep.games[chapter].root
  const moves = useMemo(() => moveTree(rep, root, hides), [rep, root, hides])
  const box = useRef<HTMLDivElement>(null)
  const id = current?.id
  // A chapter can have thousands of moves: mark the current one without drawing them all again.
  useEffect(() => {
    const el = box.current!
    const move = el.querySelector<HTMLElement>(`[data-id="${id}"]`)
    if (!move) {
      el.scrollTop = 0
      return
    }
    move.setAttribute('aria-current', 'step')
    const top = move.getBoundingClientRect().top - el.getBoundingClientRect().top
    if (top < 24 || top + move.offsetHeight > el.clientHeight - 24) el.scrollTop += top - el.clientHeight / 3
    return () => move.removeAttribute('aria-current')
  }, [id, moves])
  const go = (node: RNode) => {
    const steps = pathTo(node)
    onPick({ chapter, start: rep.nodeOf.get(root)!.pos, steps, ply: steps.length })
  }
  return (
    <>
      {rep.games.length > 1 && (
        <NativeSelect aria-label="Chapter" value={chapter} data={rep.titles.map((label, i) => ({ value: String(i), label }))}
          onChange={(e) => {
            const chapter = Number(e.target.value)
            onPick({ chapter, start: rep.nodeOf.get(rep.games[chapter].root)!.pos, steps: [], ply: 0 })
          }} />
      )}
      <div className="move-tree" ref={box} onClick={(e) => {
        const move = (e.target as Element).closest<HTMLElement>('[data-id]')
        if (!move) return
        go(rep.nodes[Number(move.dataset.id)])
        releaseFocus(move)
        // On a phone the board can be above the screen.
        const board = move.closest('main')?.querySelector('.drill-board')
        if (board && board.getBoundingClientRect().top < 0) board.scrollIntoView({ block: 'start' })
      }}>
        {moves}
      </div>
    </>
  )
}

/** Beside the board in Learn. */
export function MovesCard({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(() => !loadPrefs().hideMoves)
  return (
    <section className="card outline">
      <button className="outline-head" aria-expanded={open} onClick={() => {
        setOpen(!open)
        savePrefs({ hideMoves: open })
      }}>
        Moves
      </button>
      {open && children}
    </section>
  )
}

/** Review's line viewer: a repertoire's lines from one of its moves. */
export function ExploreLines({ move, rep, color, settings }: {
  move: RNode
  rep: Repertoire
  color: Color
  settings: PracticeSettings
}) {
  const [steps] = useState(() => pathTo(move))
  const chapter = move.chapters[0]
  const explore = useExplore({ rep, chapter, start: rep.nodeOf.get(rep.games[chapter].root)!.pos, steps, settings })
  const { fen } = explore
  return (
    <div className="study-grid">
      <div>
        <EvalFrame area="analysis" fen={fen} orientation={color}>
          <TrainingBoard fen={fen} color={color} settings={settings} last={explore.last} enabled playBoth onPlay={explore.play}
            label={`${explore.title}, ${sideName(turnOf(fen))} to move`} />
        </EvalFrame>
        <EvalLine area="analysis" fen={fen} />
        {explore.nav(explore.title)}
      </div>
      <div className="study-panel">
        {explore.notes}
        {explore.tree}
      </div>
    </div>
  )
}
