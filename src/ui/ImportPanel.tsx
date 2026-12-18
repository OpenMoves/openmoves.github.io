import { Button, Checkbox, NativeSelect, Textarea, TextInput } from '@mantine/core'
import { useRef, useState } from 'react'
import { parseStudyLink } from '../lichess'
import type { Upload } from '../pages/actions'
import type { Color } from '../pgn/types'
import { SAMPLES } from '../sample'
import type { SlotInfo } from '../storage/slots'
import { OpeningPicker } from './BrowseOpenings'
import { repertoireName } from './format'

export function ImportPanel({
  color,
  adding,
  replacing,
  reduced,
  busy,
  error,
  upload,
  cancel,
  clearError,
}: {
  color: Color
  adding: boolean
  replacing: boolean
  reduced: SlotInfo[]
  busy: string
  error: string
  upload(source: Upload): void
  cancel(): void
  clearError(): void
}) {
  const browse = !replacing
  const [method, setMethod] = useState<'text' | 'study' | null>(null)
  const [focusSearch, setFocusSearch] = useState(adding)
  const toggleMethod = (choice: 'text' | 'study') => {
    clearError()
    if (method === choice) setFocusSearch(true)
    setMethod(method === choice ? null : choice)
  }
  const [search, setSearch] = useState('')
  const [pasted, setPasted] = useState('')
  const [pasteName, setPasteName] = useState('')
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
    <div
      className="import-panel"
      onKeyDown={(e) => {
        if (browse && method && e.key === 'Escape') toggleMethod(method)
      }}
    >
      {browse ? (
        method ? (
          <button className="link back-to-openings" onClick={() => toggleMethod(method)}>
            Browse openings
          </button>
        ) : (
          <OpeningPicker
            color={color}
            autoFocus={focusSearch}
            search={search}
            onSearch={(value) => {
              setSearch(value)
              if (error) clearError()
            }}
            onImport={(study) => upload({ kind: 'study', url: study.id, chapterOnly: false })}
          />
        )
      ) : (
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
      )}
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
      <div className={'alt-sources import-choices' + (browse ? ' add-sources' : '')}>
        {browse && (
          <Button size="sm" onClick={() => input.current?.click()}>
            Upload PGN
          </Button>
        )}
        <Button size="sm" variant={method === 'study' ? 'light' : 'default'} aria-expanded={method === 'study'} onClick={() => toggleMethod('study')}>
          {browse ? 'Lichess link' : 'Lichess study'}
        </Button>
        <Button size="sm" variant={method === 'text' ? 'light' : 'default'} aria-expanded={method === 'text'} onClick={() => toggleMethod('text')}>
          Paste PGN
        </Button>
      </div>
      {method === 'study' && (
        <form
          className="paste"
          onSubmit={(e) => {
            e.preventDefault()
            upload({ kind: 'study', url, chapterOnly })
          }}
        >
          <TextInput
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
            <Checkbox label="Only this chapter" checked={chapterOnly} onChange={(e) => setChapterOnly(e.target.checked)} />
          )}
          <div className="row-actions">
            <Button type="submit" variant="filled" size="sm" disabled={!url.trim()}>
              {chapterOnly ? 'Import chapter' : 'Import study'}
            </Button>
          </div>
        </form>
      )}
      {method === 'text' && (
        <form
          className="paste"
          onSubmit={(e) => {
            e.preventDefault()
            if (pasted.trim()) upload({ kind: 'paste', text: pasted, name: pasteName })
          }}
        >
          <Textarea
            ff="monospace"
            value={pasted}
            onChange={(e) => {
              setPasted(e.target.value)
              if (error) clearError()
            }}
            placeholder={
              color === 'b'
                ? '[Event "My repertoire"]\n\n1. e4 c5 (1. d4 Nf6 2. c4 e6) 2. Nf3 d6 *'
                : '[Event "My repertoire"]\n\n1. e4 e5 (1... c5 2. Nf3) 2. Nf3 *'
            }
            rows={6}
            spellCheck={false}
            aria-label="PGN text"
            autoFocus
          />
          <TextInput
            label={<>Repertoire name <span className="muted">(optional)</span></>}
              value={pasteName}
              maxLength={100}
              placeholder="Use PGN title or first moves"
              onChange={(e) => setPasteName(e.target.value)}
          />
          <Button type="submit" size="sm" variant="filled" disabled={!pasted.trim()}>
            Import PGN
          </Button>
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!method && !replacing && sample && (
        <div className="alt-sources">
          <Button size="sm" onClick={() => upload({ kind: 'text', text: sample.pgn, name: sample.fileName })}>
            Try {sample.label}
          </Button>
        </div>
      )}
      {!method && source && (
        <div className="from-reduce">
          <NativeSelect
            aria-label="Reduced repertoire"
            value={source.slot.id ?? 'legacy'}
            onChange={(e) => setReducedId(e.target.value)}
          >
            {reduced.map(({ slot, meta }) => (
              <option key={slot.id ?? 'legacy'} value={slot.id ?? 'legacy'}>
                {repertoireName(meta.fileName)}
              </option>
            ))}
          </NativeSelect>
          <Button size="sm" onClick={() => upload({ kind: 'reduce', slot: source.slot })}>
            Use reduced copy
          </Button>
        </div>
      )}
    </div>
  )
}
