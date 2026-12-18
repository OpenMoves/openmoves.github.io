import { Button, SegmentedControl, TextInput } from '@mantine/core'
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { setEvaluation } from '../engine/evaluation'
import { openingPreview, searchOpenings, type OpeningStudy } from '../openings'
import { useSlotUpload } from '../pages/actions'
import { turnOf, type Color } from '../pgn/types'
import type { Tool } from '../storage/slots'
import { TrainingBoard } from '../board/TrainingBoard'
import { Dialog } from './Dialog'
import { EvalFrame, EvalLine } from './Evaluation'
import { plural, sideName } from './format'

/** Imports into the page it is on. */
export function BrowseOpenings({ tool }: { tool: Tool }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button aria-haspopup="dialog" onClick={() => setOpen(true)}>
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
      </Button>
      {open && <OpeningDialog tool={tool} onClose={() => setOpen(false)} />}
    </>
  )
}

function OpeningDialog({ tool, onClose }: { tool: Tool; onClose(): void }) {
  const [search, setSearch] = useState('')
  const [color, setColor] = useState<Color>()
  const { busy, error, upload, cancel, clearError } = useSlotUpload(tool)

  return (
    <Dialog title="Lichess opening studies" className="opening-dialog" onClose={() => {
      cancel()
      onClose()
    }}>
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
    </Dialog>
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
  // The list never runs the engine. Analyze opens one position with its evaluation on.
  const [analyzing, setAnalyzing] = useState<{ study: OpeningStudy; opener: HTMLButtonElement | null } | null>(null)
  const analyze = useCallback((study: OpeningStudy, opener: HTMLButtonElement | null) => {
    setEvaluation('openings', true)
    setAnalyzing({ study, opener })
  }, [])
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
      <TextInput
        type="search"
        autoFocus={autoFocus}
        data-autofocus={!inline || undefined}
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
            results.current?.querySelector<HTMLButtonElement>(':scope > li > button')?.focus()
          }
        }}
      />
      {onColor && (
        <div className="opening-filters">
          <SegmentedControl aria-label="Study side" disabled={busy} value={color ?? ''}
            data={[{ value: '', label: 'All' }, { value: 'w', label: sideName('w') }, { value: 'b', label: sideName('b') }]}
            onChange={(side) => onColor((side || undefined) as Color | undefined)} />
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
          // Up and down stay in the same column: Analyze to Analyze, Import to Import. Other
          // buttons (Try again) keep their keys.
          const column = e.target.classList.contains('opening-analyze') ? '.opening-analyze'
            : e.target.parentElement?.parentElement === e.currentTarget ? ':scope > li > button'
            : null
          if (!column) return
          // Hidden columns (no previews in a narrow list) are skipped.
          const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>(column)).filter((b) => b.offsetParent)
          const index = buttons.indexOf(e.target)
          const tasks = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: buttons.length - 1 }
          if (!Object.hasOwn(tasks, e.key)) return
          e.preventDefault()
          buttons[tasks[e.key as keyof typeof tasks]]?.focus()
        }}
      >
        {matches.map((study) => (
          <li key={study.id}>
            <OpeningDetails study={study} inline={inline} onAnalyze={analyze} />
            <Button
              size="sm"
              aria-label={'Import ' + study.name + ' for ' + sideName(study.color)}
              disabled={busy}
              onClick={() => onImport(study)}
            >
              Import
            </Button>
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
      {analyzing && (
        <OpeningAnalysis
          study={analyzing.study}
          onClose={() => {
            setAnalyzing(null)
            analyzing.opener?.focus()
          }}
        />
      )}
    </div>
  )
}

/** The exact position of a list preview, larger, with Stockfish's evaluation. */
function OpeningAnalysis({ study, onClose }: { study: OpeningStudy; onClose(): void }) {
  const preview = useMemo(() => openingPreview(study.moves), [study.moves])
  const turn = turnOf(preview.fen)

  return (
    <Dialog title={study.name} className="opening-analysis" onClose={onClose}>
        <p className="muted">
          <strong>{preview.notation}</strong> · {sideName(turn)} to move
        </p>
        <EvalFrame area="openings" fen={preview.fen} orientation={study.color}>
          <TrainingBoard
            fen={preview.fen}
            color={study.color}
            label={`${study.name} after ${preview.notation}, ${sideName(turn)} to move`}
          />
        </EvalFrame>
        <EvalLine area="openings" fen={preview.fen} />
    </Dialog>
  )
}

const OpeningDetails = memo(function OpeningDetails({ study, inline, onAnalyze }: {
  study: OpeningStudy
  inline: boolean
  onAnalyze(study: OpeningStudy, opener: HTMLButtonElement | null): void
}) {
  const preview = useMemo(() => openingPreview(study.moves), [study.moves])
  const analyze = useRef<HTMLButtonElement>(null)
  // No engine in the list: Analyze opens the position with its evaluation.
  return (
    <>
      {/* A pointer shortcut. The Analyze button is the same action for keyboards and screen readers. */}
      <div
        className="opening-preview"
        aria-hidden="true"
        title="Analyze this position"
        onClick={() => onAnalyze(study, analyze.current)}
      >
        <TrainingBoard fen={preview.fen} color={study.color} settings={{ coordinates: false }} />
      </div>
      <div className="opening-info">
        <h3>{study.name}</h3>
        <div className="opening-moves">
          {preview.notation}{' '}
          <button
            ref={analyze}
            type="button"
            className="link opening-analyze"
            aria-label={`Analyze ${study.name} after ${preview.notation}`}
            aria-haspopup="dialog"
            onClick={() => onAnalyze(study, analyze.current)}
          >
            Analyze
          </button>
        </div>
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
