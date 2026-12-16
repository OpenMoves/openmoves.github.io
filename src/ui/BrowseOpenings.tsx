import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { openingPreview, searchOpenings, type OpeningStudy } from '../openings'
import { useSlotUpload } from '../pages/actions'
import type { Color } from '../pgn/types'
import { Board } from './Board'
import { plural, sideName } from './format'

/** The main shortcut starts with both sides. The import panel starts with its own color. */
export function BrowseOpenings({ color }: { color?: Color }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        type="button"
        className={color ? 'link small' : 'btn'}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        {!color && (
          <svg
            aria-hidden="true"
            width="18"
            height="18"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <circle cx="10" cy="10" r="7" />
            <path d="m15 15 6 6" />
          </svg>
        )}
        Browse openings
      </button>
      {open && createPortal(<OpeningDialog initialColor={color} onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}

function OpeningDialog({ initialColor, onClose }: { initialColor?: Color; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const results = useRef<HTMLUListElement>(null)
  const [query, setQuery] = useState('')
  const [color, setColor] = useState(initialColor)
  const { busy, error, upload, cancel, clearError } = useSlotUpload('practice')
  const matches = searchOpenings(query, color)
  const searchUrl = 'https://lichess.org/study/search?q=' + encodeURIComponent(query.trim() || 'opening')

  useEffect(() => {
    const d = dialog.current!
    if (!d.open) d.showModal()
    d.querySelector('input')?.focus()
  }, [])
  useLayoutEffect(() => {
    if (results.current) results.current.scrollTop = 0
  }, [query, color])

  const close = () => {
    cancel()
    dialog.current?.close()
  }

  return (
    <dialog
      className="dialog opening-dialog"
      ref={dialog}
      aria-labelledby="openings-title"
      onClose={onClose}
      onCancel={(e) => {
        e.preventDefault()
        if (busy) cancel()
        else close()
      }}
      onClick={(e) => {
        if (e.target === dialog.current) close()
      }}
    >
      <div className="dialog-inner">
        <header className="dialog-head">
          <h2 id="openings-title">Lichess opening studies</h2>
          <button type="button" className="btn ghost icon" onClick={close} aria-label="Close">
            ✕
          </button>
        </header>
        <input
          type="search"
          value={query}
          maxLength={120}
          spellCheck={false}
          autoComplete="off"
          autoCapitalize="off"
          placeholder="Opening, moves or author"
          aria-label="Search by opening, moves or author"
          disabled={!!busy}
          onChange={(e) => {
            setQuery(e.target.value)
            clearError()
          }}
        />
        <div className="opening-filters" role="group" aria-label="Study side">
          {([undefined, 'w', 'b'] as const).map((side) => (
            <button
              type="button"
              key={side ?? 'all'}
              className={'chip' + (side === color ? ' on' : '')}
              aria-pressed={side === color}
              disabled={!!busy}
              onClick={() => {
                setColor(side)
                clearError()
              }}
            >
              {side ? sideName(side) : 'All'}
            </button>
          ))}
          <span className="muted small" role="status">
            {plural(matches.length, 'study', 'studies')}
          </span>
        </div>
        <ul ref={results} className="opening-list" aria-label="Opening studies" aria-busy={!!busy}>
          {matches.map((study) => (
            <li key={study.id}>
              <OpeningDetails study={study} />
              <button
                type="button"
                className="btn small"
                aria-label={'Import ' + study.name + ' for ' + sideName(study.color)}
                disabled={!!busy}
                onClick={() => void upload(study.color, { kind: 'study', url: study.id, chapterOnly: false })}
              >
                Import
              </button>
            </li>
          ))}
          {!matches.length && (
            <li className="no-openings">
              <p>No matching studies.</p>
              {color && searchOpenings(query).length > 0 && (
                <button type="button" className="link" onClick={() => setColor(undefined)}>
                  Show both sides
                </button>
              )}
            </li>
          )}
        </ul>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {busy ? (
          <div className="import-progress">
            <span role="status">{busy}</span>
            <button type="button" className="link" onClick={cancel}>
              Cancel
            </button>
          </div>
        ) : (
          <a className="link small" target="_blank" rel="noreferrer" href={searchUrl}>
            Search all Lichess studies ↗
          </a>
        )}
      </div>
    </dialog>
  )
}

const OpeningDetails = memo(function OpeningDetails({ study }: { study: OpeningStudy }) {
  const preview = useMemo(() => openingPreview(study.moves), [study.moves])
  return (
    <>
      <div className="opening-preview" aria-hidden="true">
        <Board fen={preview.fen} orientation={study.color} coordinates={false} />
      </div>
      <div className="opening-info">
        <h3>{study.name}</h3>
        <div className="opening-moves">{preview.notation}</div>
        <div className="muted">
          {sideName(study.color)} · {plural(study.chapters, 'chapter')} ·{' '}
          <a
            href={'https://lichess.org/study/' + study.id}
            target="_blank"
            rel="noreferrer"
            aria-label={'View ' + study.name + ' by ' + study.author + ' on Lichess'}
          >
            {study.author} ↗
          </a>
        </div>
      </div>
    </>
  )
})
