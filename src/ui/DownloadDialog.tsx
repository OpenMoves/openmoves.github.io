import { Button, Checkbox, Radio } from '@mantine/core'
import { useMemo, useState } from 'react'
import { exportPgn, reducedFileName, type ExportOptions } from '../export'
import { chapterSurvival, type Repertoire } from '../repertoire'
import { Dialog } from './Dialog'
import { downloadBlob } from './download'
import { formatSize, plural } from './format'

interface Props {
  rep: Repertoire
  fileName: string
  /** Sends this exact text to Practice. */
  onPractice(text: string, mode: ExportOptions['mode']): void
  practiceLabel: string
  practiceIssue: string | null
  onClose(): void
}

const PREVIEW_CHARS = 12000

export function DownloadDialog({ rep, fileName, onPractice, practiceLabel, practiceIssue, onClose }: Props) {
  const [mode, setMode] = useState<ExportOptions['mode']>('chapters')
  const [comments, setComments] = useState(true)
  const [nags, setNags] = useState(true)
  const [copied, setCopied] = useState(false)

  // The event name of the game when chapters are merged.
  const title = `${fileName.replace(/\.pgn$/i, '')} (reduced)`
  const result = useMemo(() => exportPgn(rep, { mode, comments, nags }, title), [rep, mode, comments, nags, title])
  const keptChapters = useMemo(() => chapterSurvival(rep).filter(Boolean).length, [rep])
  const file = useMemo(() => new Blob([result.text], { type: 'application/x-chess-pgn;charset=utf-8' }), [result])
  const outName = reducedFileName(fileName)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(result.text)
    } catch {
      const ta = document.createElement('textarea')
      ta.value = result.text
      document.querySelector('dialog[open]')?.appendChild(ta)
      ta.select()
      document.execCommand('copy')
      ta.remove()
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1600)
  }

  return (
    <Dialog title="Export PGN" onClose={onClose} actions={(
      <>
        <Button variant="subtle" onClick={copy}>
          {copied ? 'Copied ✓' : 'Copy PGN'}
        </Button>
        <Button onClick={() => downloadBlob(outName, file)} title={outName}>
          Download PGN
        </Button>
        <Button variant="filled" disabled={!!practiceIssue} onClick={() => onPractice(result.text, mode)}
          title={practiceIssue ?? 'Open this PGN in Study'}>
          {practiceLabel}
        </Button>
      </>
    )}>
      <p className="dl-summary">
        {plural(result.lines, 'line')} in {plural(result.games, 'game')} · {formatSize(file.size)}
      </p>

      <div className="dl-options">
        {rep.games.length > 1 && (
          <Radio.Group label="Chapters" value={mode} onChange={(value) => setMode(value as ExportOptions['mode'])}>
            <Radio value="chapters" label={<>Keep separate <span className="muted">({keptChapters}/{rep.games.length})</span></>} />
            <Radio value="merged" label="Merge into one game" />
          </Radio.Group>
        )}
        <fieldset>
          <legend>Include</legend>
          <Checkbox label="Comments" checked={comments} onChange={(e) => setComments(e.target.checked)} />
          <Checkbox label="Annotations (!, ?, ±)" checked={nags} onChange={(e) => setNags(e.target.checked)} />
        </fieldset>
      </div>

      <pre className="pgn-preview" tabIndex={0} aria-label="Preview">
        {result.text.length > PREVIEW_CHARS ? `${result.text.slice(0, PREVIEW_CHARS)}\n…` : result.text}
      </pre>

      {practiceIssue && <p className="warn">{practiceIssue}</p>}
    </Dialog>
  )
}
