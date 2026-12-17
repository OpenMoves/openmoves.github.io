import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { openingPreview, searchOpenings, type OpeningStudy } from '../openings'
import { useSlotUpload } from '../pages/actions'
import type { Color } from '../pgn/types'
import { Board } from './Board'
import { plural, sideName } from './format'

export function BrowseOpenings() {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" className="btn" aria-haspopup="dialog" onClick={() => setOpen(true)}>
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
        Browse openings
      </button>
      {open && createPortal(<OpeningDialog onClose={() => setOpen(false)} />, document.body)}
    </>
  )
}

function OpeningDialog({ onClose }: { onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [search, setSearch] = useState('')
  const [color, setColor] = useState<Color>()
  const { busy, error, upload, cancel, clearError } = useSlotUpload('practice')

  useEffect(() => {
    const d = dialog.current!
    if (!d.open) d.showModal()
    d.querySelector('input')?.focus()
  }, [])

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
        <OpeningPicker
          color={color}
          onColor={(side) => {
            setColor(side)
            clearError()
          }}
          search={search}
          onSearch={(value) => {
            setSearch(value)
            clearError()
          }}
          busy={!!busy}
          onImport={(study) => void upload(study.color, { kind: 'study', url: study.id, chapterOnly: false })}
        />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {busy && (
          <div className="import-progress">
            <span role="status">{busy}</span>
            <button type="button" className="link" onClick={cancel}>
              Cancel
            </button>
          </div>
        )}
      </div>
    </dialog>
  )
}

/** Inline lists use a fixed side. The full browser can filter both sides. */
export function OpeningPicker({
  color,
  onColor,
  search: query,
  onSearch,
  onImport,
  busy = false,
  autoFocus = false,
}: {
  color?: Color
  onColor?(side?: Color): void
  search: string
  onSearch(value: string): void
  onImport(study: OpeningStudy): void
  busy?: boolean
  autoFocus?: boolean
}) {
  const results = useRef<HTMLUListElement>(null)
  const inline = !onColor
  const matches = searchOpenings(query, color)
  const searchUrl = 'https://lichess.org/study/search?q=' + encodeURIComponent(query.trim() || 'opening')

  useLayoutEffect(() => {
    if (results.current) results.current.scrollTop = 0
  }, [query, color])

  return (
    <div className={inline ? 'opening-picker inline-openings' : 'opening-picker'}>
      {inline && (
        <div className="opening-filters">
          <strong>Lichess openings</strong>
          <span className="muted small" role="status">
            {plural(matches.length, 'study', 'studies')}
          </span>
        </div>
      )}
      <input
        type="search"
        autoFocus={autoFocus}
        value={query}
        maxLength={120}
        spellCheck={false}
        autoComplete="off"
        autoCapitalize="off"
        placeholder="Opening, moves or author"
        aria-label={inline && color ? 'Search openings for ' + sideName(color) : 'Search by opening, moves or author'}
        disabled={busy}
        onChange={(e) => onSearch(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && matches.length) {
            e.preventDefault()
            results.current?.querySelector('button')?.focus()
          }
        }}
      />
      {onColor && (
        <div className="opening-filters" role="group" aria-label="Study side">
          {([undefined, 'w', 'b'] as const).map((side) => (
            <button
              type="button"
              key={side ?? 'all'}
              className={'chip' + (side === color ? ' on' : '')}
              aria-pressed={side === color}
              disabled={busy}
              onClick={() => onColor(side)}
            >
              {side ? sideName(side) : 'All'}
            </button>
          ))}
          <span className="muted small" role="status">
            {plural(matches.length, 'study', 'studies')}
          </span>
        </div>
      )}
      <ul
        ref={results}
        className="opening-list"
        aria-label={inline && color ? 'Opening studies for ' + sideName(color) : 'Opening studies'}
        aria-busy={busy}
        tabIndex={inline && matches.length ? 0 : undefined}
        onKeyDown={(e) => {
          if (!inline || e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || !(e.target instanceof HTMLButtonElement)) return
          const buttons = Array.from(e.currentTarget.querySelectorAll('button'))
          const index = buttons.indexOf(e.target)
          const tasks = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: buttons.length - 1 }
          if (!Object.hasOwn(tasks, e.key)) return
          e.preventDefault()
          buttons[tasks[e.key as keyof typeof tasks]]?.focus()
        }}
      >
        {matches.map((study) => (
          <li key={study.id}>
            <OpeningDetails study={study} inline={inline} />
            <button
              type="button"
              className="btn small"
              aria-label={'Import ' + study.name + ' for ' + sideName(study.color)}
              disabled={busy}
              onClick={() => onImport(study)}
            >
              Import
            </button>
          </li>
        ))}
        {!matches.length && (
          <li className="no-openings">
            <p>No matching studies.</p>
            {onColor && color && searchOpenings(query).length > 0 && (
              <button type="button" className="link" onClick={() => onColor(undefined)}>
                Show both sides
              </button>
            )}
          </li>
        )}
      </ul>
      {!busy && (
        <div className="opening-links">
          <a className="link small" target="_blank" rel="noreferrer" href={searchUrl}>
            {inline ? 'Search Lichess' : 'Search all Lichess studies'}&nbsp;↗
          </a>
        </div>
      )}
    </div>
  )
}

const OpeningDetails = memo(function OpeningDetails({ study, inline }: { study: OpeningStudy; inline: boolean }) {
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
          {!inline && sideName(study.color) + ' · '}
          {plural(study.chapters, 'chapter')} ·{' '}
          <a
            href={'https://lichess.org/study/' + study.id}
            target="_blank"
            rel="noreferrer"
            aria-label={'View ' + study.name + ' by ' + study.author + ' on Lichess'}
          >
            {study.author}&nbsp;↗
          </a>
        </div>
      </div>
    </>
  )
})
