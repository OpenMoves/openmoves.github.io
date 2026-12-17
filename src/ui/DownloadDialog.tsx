import { useEffect, useMemo, useRef, useState } from 'react'
import { exportPgn, reducedFileName, type ExportOptions } from '../export'
import { chapterSurvival, type Repertoire } from '../repertoire'
import { downloadText } from './download'
import { formatSize, plural } from './format'

interface Props {
  rep: Repertoire
  fileName: string
  /** Event name of the game when chapters are merged. */
  title: string
  /** Sends this exact text to Practice. */
  onPractice(text: string, mode: ExportOptions['mode']): void
  practiceIssue: string | null
  onClose(): void
}

const PREVIEW_CHARS = 12000

export function DownloadDialog({ rep, fileName, title, onPractice, practiceIssue, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const [mode, setMode] = useState<ExportOptions['mode']>('chapters')
  const [comments, setComments] = useState(true)
  const [nags, setNags] = useState(true)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    const d = ref.current
    if (d && !d.open) d.showModal()
  }, [])

  const result = useMemo(() => exportPgn(rep, { mode, comments, nags }, title), [rep, mode, comments, nags, title])
  const keptChapters = useMemo(() => chapterSurvival(rep).filter(Boolean).length, [rep])
  const bytes = useMemo(() => new Blob([result.text]).size, [result])
  const outName = reducedFileName(fileName)

  const download = () => downloadText(outName, result.text, 'application/x-chess-pgn;charset=utf-8')

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(result.text)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = result.text
      ref.current?.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  return (
    <dialog
      ref={ref}
      className="dialog"
      onClose={onClose}
      onClick={(e) => {
        if (e.target === ref.current) ref.current.close()
      }}
      aria-labelledby="dl-title"
    >
      <div className="dialog-inner">
        <header className="dialog-head">
          <h2 id="dl-title">Export PGN</h2>
          <button className="btn ghost icon" onClick={() => ref.current?.close()} aria-label="Close">
            ✕
          </button>
        </header>

        <p className="dl-summary">
          {plural(result.lines, 'line')} in {plural(result.games, 'game')} · {formatSize(bytes)}
        </p>

        <div className="dl-options">
          {rep.games.length > 1 && (
            <fieldset>
              <legend>Chapters</legend>
              <label>
                <input type="radio" name="mode" checked={mode === 'chapters'} onChange={() => setMode('chapters')} />
                <span>
                  Keep separate <span className="muted">({keptChapters}/{rep.games.length})</span>
                </span>
              </label>
              <label>
                <input type="radio" name="mode" checked={mode === 'merged'} onChange={() => setMode('merged')} />
                <span>Merge into one game</span>
              </label>
            </fieldset>
          )}
          <fieldset>
            <legend>Include</legend>
            <label>
              <input type="checkbox" checked={comments} onChange={(e) => setComments(e.target.checked)} />
              <span>Comments</span>
            </label>
            <label>
              <input type="checkbox" checked={nags} onChange={(e) => setNags(e.target.checked)} />
              <span>Annotations (!, ?, ±)</span>
            </label>
          </fieldset>
        </div>

        <pre className="pgn-preview" tabIndex={0} aria-label="Preview">
          {result.text.length > PREVIEW_CHARS ? `${result.text.slice(0, PREVIEW_CHARS)}\n…` : result.text}
        </pre>

        {practiceIssue && <p className="warn">{practiceIssue}</p>}
        <footer className="dialog-foot">
          <button className="btn ghost" onClick={copy}>
            {copied ? 'Copied ✓' : 'Copy PGN'}
          </button>
          <button className="btn" onClick={download} title={outName}>
            Download PGN
          </button>
          <button
            className="btn primary"
            disabled={!!practiceIssue}
            onClick={() => onPractice(result.text, mode)}
            title={practiceIssue ?? 'Open this PGN in Practice'}
          >
            Add to my repertoire
          </button>
        </footer>
      </div>
    </dialog>
  )
}
