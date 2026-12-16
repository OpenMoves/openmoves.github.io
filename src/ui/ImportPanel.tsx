import { useRef, useState } from 'react'
import { parseStudyLink } from '../lichess'
import type { Upload } from '../pages/actions'
import type { Color } from '../pgn/types'
import { SAMPLES } from '../sample'
import type { SlotInfo } from '../storage/slots'
import { BrowseOpenings } from './BrowseOpenings'
import { repertoireName } from './format'

export function ImportPanel({
  color,
  browse,
  reduced,
  busy,
  error,
  upload,
  cancel,
  clearError,
}: {
  color: Color
  browse: boolean
  reduced: SlotInfo[]
  busy: string
  error: string
  upload(source: Upload): void
  cancel(): void
  clearError(): void
}) {
  const [method, setMethod] = useState<'text' | 'study' | null>(null)
  const toggleMethod = (choice: 'text' | 'study') => {
    clearError()
    setMethod(method === choice ? null : choice)
  }
  const [pasted, setPasted] = useState('')
  const [url, setUrl] = useState('')
  const [chapterOnly, setChapterOnly] = useState(false)
  const [reducedId, setReducedId] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const sample = SAMPLES.find((s) => s.id === (color === 'w' ? 'white-e4' : 'black-caro'))
  const source = reduced.find((i) => (i.slot.id ?? 'legacy') === reducedId) ?? reduced[0]
  if (busy)
    return (
      <div className="import-progress">
        <span role="status">{busy}</span>
        <button className="link" onClick={cancel}>
          Cancel
        </button>
      </div>
    )
  return (
    <div className="import-panel">
      <button className="dropzone" onClick={() => input.current?.click()}>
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
        <strong>Upload PGN</strong>
      </button>
      <input
        ref={input}
        type="file"
        accept=".pgn,.txt,application/x-chess-pgn,application/vnd.chess-pgn,text/plain"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) upload({ kind: 'file', file })
          e.target.value = ''
        }}
      />
      <div className="alt-sources import-choices">
        <button className="btn small" aria-expanded={method === 'study'} onClick={() => toggleMethod('study')}>
          Lichess study
        </button>
        <button className="btn small" aria-expanded={method === 'text'} onClick={() => toggleMethod('text')}>
          Paste PGN
        </button>
      </div>
      {method === 'study' && (
        <form
          className="paste"
          onSubmit={(e) => {
            e.preventDefault()
            upload({ kind: 'study', url, chapterOnly })
          }}
        >
          <input
            type="text"
            aria-label="Lichess study link"
            placeholder="Public study link or ID"
            autoFocus
            value={url}
            spellCheck={false}
            onChange={(e) => {
              setUrl(e.target.value)
              setChapterOnly(false)
              if (error) clearError()
            }}
          />
          {parseStudyLink(url)?.chapterId && (
            <label>
              <input type="checkbox" checked={chapterOnly} onChange={(e) => setChapterOnly(e.target.checked)} /> Only this chapter
            </label>
          )}
          <div className="row-actions">
            <button className="btn primary small" disabled={!url.trim()}>
              {chapterOnly ? 'Import chapter' : 'Import study'}
            </button>
            {browse && <BrowseOpenings color={color} />}
          </div>
        </form>
      )}
      {method === 'text' && (
        <div className="paste">
          <textarea
            value={pasted}
            onChange={(e) => setPasted(e.target.value)}
            placeholder={'[Event "My repertoire"]\n\n1. e4 e5 (1... c5 2. Nf3) 2. Nf3 *'}
            rows={6}
            spellCheck={false}
            aria-label="PGN text"
            autoFocus
          />
          <button
            className="btn small primary"
            disabled={!pasted.trim()}
            onClick={() => upload({ kind: 'text', text: pasted, name: 'pasted-repertoire.pgn' })}
          >
            Import PGN
          </button>
        </div>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!method && sample && (
        <div className="alt-sources">
          <button className="chip" onClick={() => upload({ kind: 'text', text: sample.pgn, name: sample.fileName })}>
            Try {sample.label}
          </button>
        </div>
      )}
      {!method && source && (
        <div className="from-reduce">
          <select
            aria-label="Reduced repertoire"
            value={source.slot.id ?? 'legacy'}
            onChange={(e) => setReducedId(e.target.value)}
          >
            {reduced.map(({ slot, meta }) => (
              <option key={slot.id ?? 'legacy'} value={slot.id ?? 'legacy'}>
                {repertoireName(meta.fileName)}
              </option>
            ))}
          </select>
          <button className="btn small" onClick={() => upload({ kind: 'reduce', slot: source.slot })}>
            Use reduced copy
          </button>
        </div>
      )}
    </div>
  )
}
