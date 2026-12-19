// Choosing which moves to keep at the position Study asks about, with Reduce's switches, without
// leaving the question. Nothing changes until it is saved.

import { Button } from '@mantine/core'
import { useEffect, useMemo, useReducer, useRef, useState, type ComponentProps } from 'react'
import type { BoardProps } from '../board/TrainingBoard'
import { analysis, targetOf, type Target } from '../engine/analysis'
import { useEvaluationSwitch, type EvalArea } from '../engine/evaluation'
import { openStudyPosition, type StudyPosition } from '../pages/actions'
import { positionComments, setMove, switchesDiffer, type PNode, type RNode } from '../repertoire'
import type { Slot } from '../storage/keys'
import { BranchPanel, playToKeep, useSwitchKeys } from '../ui/BranchPanel'
import { moveArrows } from '../ui/moveArrows'
import { NextButton } from '../ui/NextButton'

/** `area`: the page's evaluation switch. `position`: the one to reduce, in the repertoire Study uses. `previous`: the move that led there. */
export function useReduceHere({ area, slot, position, previous, suspended = false, onOpen, onSave }: {
  area: EvalArea
  slot?: Slot
  position: PNode
  previous?: RNode
  suspended?: boolean
  onOpen?(): void
  onSave?(at: StudyPosition): Promise<void>
}) {
  const [at, setAt] = useState<StudyPosition | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [hover, setHover] = useState<number | null>(null)
  /** A position further on, pointed at in the list. */
  const [preview, setPreview] = useState<RNode | null>(null)
  const [version, changed] = useReducer((v: number) => v + 1, 0)
  /** For undo: which moves were on, and whether they had been chosen. */
  const before = useRef<{ on: boolean[]; decided: boolean }[]>([])
  const target = useMemo(() => at && targetOf(at.node), [at])

  /** Opening and saving, one at a time. */
  async function run(work: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await work()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const open = () => run(async () => {
    setAt(await openStudyPosition(slot!, position.key))
    before.current = []
    onOpen?.()
  })
  function close() {
    setAt(null)
    setError('')
    setHover(null)
    setPreview(null)
  }

  const set = ({ doc, node }: StudyPosition, on: boolean[], decided: boolean) => {
    node.moves.forEach((move, i) => setMove(doc.rep, move, on[i]))
    node.decided = decided
    changed()
  }
  const keep = (kept: (move: RNode) => boolean) => {
    if (!at) return
    const { moves, decided } = at.node
    before.current.push({ on: moves.map((move) => move.enabled), decided })
    set(at, moves.map(kept), true)
  }
  const actions = {
    onToggle: (c: RNode) => keep((move) => (move === c ? !c.enabled : move.enabled)),
    onOnly: (c: RNode) => keep((move) => move === c),
    onAll: (on: boolean) => keep(() => on),
    onUndo: () => {
      const last = before.current.pop()
      if (at && last) set(at, last.on, last.decided)
    },
  }
  useSwitchKeys({ moves: at?.node.moves, suspended: suspended || busy || !at, ...actions })

  const warning = error && <p className="warn" role="alert">{error}</p>
  const board: Partial<BoardProps> & { fen: string } | null = at && {
    fen: preview?.fen ?? position.fen,
    last: preview ?? previous,
    arrows: preview ? undefined : moveArrows(at.node, undefined, hover),
    mark: undefined,
    enabled: !preview && !busy,
    choices: target!.moves,
    onPlay: (move) => playToKeep(at.node, move.lan, actions.onToggle, actions.onOnly),
  }
  return {
    /** What the board shows while it is open. */
    board,
    button: (
      <>
        <Button variant="light" loading={busy} onClick={() => void open()}>Reduce other moves</Button>
        {warning}
      </>
    ),
    card: at && (
      <div inert={busy} aria-busy={busy}>
        <ScoredPanel area={area} target={target!} rep={at.doc.rep} node={at.node} version={version} hoverChild={hover} notes={positionComments(at.node)}
          onHoverChild={setHover} onPreview={setPreview} canUndo={before.current.length > 0} {...actions}>
          {warning}
          <div className="row-actions">
            <NextButton title="Save" variant="filled" loading={busy} disabled={!switchesDiffer(at.doc.rep, at.doc.study!.off)}
              onClick={() => void run(() => onSave!(at).then(close))}>Save</NextButton>
            <Button variant="subtle" onClick={close}>Cancel</Button>
          </div>
        </ScoredPanel>
      </div>
    ),
  }
}

/** Reduce's panel, with Stockfish's scores of the moves while the page's Evaluation is on. */
function ScoredPanel({ target, ...panel }: { target: Target } & ComponentProps<typeof BranchPanel>) {
  const evaluation = useEvaluationSwitch(panel.area)
  useEffect(() => {
    if (!evaluation) return
    analysis.focus([target])
    return () => analysis.focus([])
  }, [evaluation, target])
  return <BranchPanel {...panel} />
}
