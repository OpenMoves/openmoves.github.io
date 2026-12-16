import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import { readPgnFile } from '../load'
import type { Color } from '../pgn/types'
import { countMoves } from '../practice/srs'
import { SAMPLES } from '../sample'
import type { SlotInfo, Tool } from '../storage/slots'
import type { UploadStatus } from '../pages/actions'
import { formatSize, plural, sideName, timeAgo } from './format'

interface Props {
  tool: Tool
  color: Color
  /** undefined while loading, null when the slot is empty. */
  info: SlotInfo | null | undefined
  status: UploadStatus
  onUpload(text: string, fileName: string): void
  onOpen(): void
  onRemove(): void
  /** Shown in an empty slot, under the upload options. */
  extra?: ReactNode
}

const SAMPLE_FOR: Record<Color, string> = { w: 'white-e4', b: 'black-caro' }

export function SlotCard({ tool, color, info, status, onUpload, onOpen, onRemove, extra }: Props) {
  const [dragging, setDragging] = useState(false)
  const [pasting, setPasting] = useState(false)
  const [pasted, setPasted] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const sample = SAMPLES.find((s) => s.id === SAMPLE_FOR[color])

  const readFile = async (file: File) => onUpload(await readPgnFile(file), file.name)
  const drop = {
    onDragOver: (e: DragEvent) => {
      e.preventDefault()
      setDragging(true)
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      setDragging(false)
      const file = e.dataTransfer.files[0]
      if (file) void readFile(file)
    },
  }
  const choose = () => input.current?.click()
  const reading = status.busy ? `Reading…${status.progress ? ` ${Math.round(status.progress * 100)}%` : ''}` : null

  return (
    <section className={`card slot${info ? ' filled' : ''}${dragging ? ' dragging' : ''}`} aria-busy={status.busy} {...drop}>
      <header className="slot-head">
        <svg className="slot-king" viewBox="0 0 40 40" width="34" height="34" aria-hidden="true">
          <use href={`#op-${color}k`} />
        </svg>
        <h2>{sideName(color)} repertoire</h2>
      </header>

      {info === undefined ? (
        <p className="muted slot-loading">Loading…</p>
      ) : info ? (
        <>
          <div className="file-line">
            <span className="file-icon" aria-hidden="true">
              ♞
            </span>
            <div>
              <strong>{info.meta.fileName}</strong>
              <div className="muted small">
                {formatSize(info.meta.size)} · added {timeAgo(info.meta.savedAt)}
              </div>
            </div>
          </div>
          {tool === 'reduce' ? <ReviewLine info={info} /> : <PracticeLine info={info} />}
          <div className="row-actions">
            <button className="btn primary" onClick={onOpen} disabled={status.busy}>
              {reading ?? (tool === 'reduce' ? (info.review ? 'Continue →' : 'Start reviewing →') : 'Practice →')}
            </button>
            <button className="btn ghost" onClick={choose} disabled={status.busy} title="Load a different PGN here">
              Replace…
            </button>
            <button className="btn ghost danger-text" onClick={onRemove} disabled={status.busy}>
              Remove
            </button>
          </div>
        </>
      ) : (
        <>
          <div
            className={`dropzone${dragging ? ' dragging' : ''}`}
            onClick={choose}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                choose()
              }
            }}
          >
            <svg viewBox="0 0 24 24" width="26" height="26" aria-hidden="true">
              <path
                d="M12 16V4m0 0-4.5 4.5M12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <strong>{reading ?? 'Drop a .pgn file here, or click to choose one'}</strong>
            <span className="muted small">One game with variations, or a study with many chapters</span>
          </div>
          <div className="alt-sources">
            <button className="link" onClick={() => setPasting((v) => !v)} disabled={status.busy}>
              {pasting ? 'Hide the text box' : 'Paste PGN text'}
            </button>
            {sample && (
              <>
                <span className="muted">or try a sample:</span>
                <button className="chip" onClick={() => onUpload(sample.pgn, sample.fileName)} disabled={status.busy}>
                  {sample.label}
                </button>
              </>
            )}
          </div>
          {pasting && (
            <div className="paste">
              <textarea
                value={pasted}
                onChange={(e) => setPasted(e.target.value)}
                placeholder={'[Event "My repertoire"]\n\n1. e4 e5 (1... c5 2. Nf3) 2. Nf3 *'}
                rows={6}
                spellCheck={false}
                aria-label="PGN text"
              />
              <button
                className="btn"
                disabled={!pasted.trim() || status.busy}
                onClick={() => onUpload(pasted, 'pasted-repertoire.pgn')}
              >
                Use this PGN
              </button>
            </div>
          )}
          {extra}
        </>
      )}
      {status.error && <p className="error">{status.error}</p>}
      <input
        ref={input}
        type="file"
        accept=".pgn,.txt,application/x-chess-pgn,application/vnd.chess-pgn,text/plain"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void readFile(file)
          e.target.value = ''
        }}
      />
    </section>
  )
}

function ReviewLine({ info }: { info: SlotInfo }) {
  const r = info.review
  if (!r) return <p className="slot-stats muted">Not reviewed yet.</p>
  const pct = r.branches ? (r.reviewed / r.branches) * 100 : 100
  return (
    <>
      <p className="slot-stats">
        {r.reviewed.toLocaleString()} of {plural(r.branches, 'branch point')} reviewed · {r.lines.toLocaleString()} of{' '}
        {plural(r.originalLines, 'line')} kept
      </p>
      <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={r.branches} aria-valuenow={r.reviewed}>
        <div style={{ width: `${pct}%` }} />
      </div>
    </>
  )
}

function PracticeLine({ info }: { info: SlotInfo }) {
  const s = info.practice
  if (!s) return <p className="slot-stats muted">Not practiced yet.</p>
  const c = countMoves(s, Date.now())
  return (
    <>
      <p className="slot-stats">
        {plural(c.total, 'moves' in s ? 'move' : 'line')} · {c.learned.toLocaleString()} learned ·{' '}
        <span className={c.due ? 'due-text' : undefined}>{c.due.toLocaleString()} due</span> · {c.fresh.toLocaleString()} new
        <span className="muted"> · practiced {timeAgo(s.savedAt)}</span>
      </p>
      <LearnBar counts={c} />
    </>
  )
}

/** Progress for the current practice selection. */
export function LearnBar({ counts }: { counts: { total: number; learned: number; due: number } }) {
  const t = counts.total || 1
  return (
    <div className="progress stacked" role="img" aria-label={`${counts.learned} of ${counts.total} learned, ${counts.due} due`}>
      <div style={{ width: `${(counts.learned / t) * 100}%` }} />
      <div className="due" style={{ width: `${(counts.due / t) * 100}%` }} />
    </div>
  )
}
