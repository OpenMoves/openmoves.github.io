import { useEffect, useId, useState, type DragEvent } from 'react'
import { removeSlot, useSlotInfos, useSlotUpload } from '../pages/actions'
import type { Color } from '../pgn/types'
import { countMoves } from '../practice/srs'
import { navigate } from '../router'
import type { Slot } from '../storage/keys'
import { renameSlot, SIDES, store, type SlotInfo, type Tool } from '../storage/slots'
import { ImportPanel } from './ImportPanel'
import { RepertoireMenu } from './RepertoireMenu'
import { formatSize, plural, repertoireName, sideName, timeAgo } from './format'
import './studyList.css'

export function RepertoireLibrary({ tool, library }: { tool: Tool; library: ReturnType<typeof useSlotInfos> }) {
  const { infos, failed, refresh } = library
  const reduced = useSlotInfos(tool === 'practice' ? 'reduce' : null)
  // Reduce also lists the repertoires saved in Study, each opening its Reduce view.
  const study = useSlotInfos(tool === 'reduce' ? 'practice' : null)
  // That list comes before the import options: wait for it, so the options never move down once shown.
  const waiting = tool === 'reduce' && !study.infos && !study.failed
  if (failed)
    return (
      <LibraryError
        onRetry={() => {
          void refresh()
          if (reduced.failed) void reduced.refresh()
          if (study.failed) void study.refresh()
        }}
      />
    )
  return (
    <>
      {reduced.failed && <LibraryError reduced onRetry={reduced.refresh} />}
      {study.failed && <LibraryError study onRetry={study.refresh} />}
      <div className="slots">
        {SIDES.map((color) => (
          <SlotCard
            key={color}
            tool={tool}
            color={color}
            files={waiting ? undefined : infos?.filter((i) => i.slot.color === color)}
            reduced={reduced.infos?.filter((i) => i.slot.color === color) ?? []}
            study={study.infos?.filter((i) => i.slot.color === color)}
            refresh={refresh}
          />
        ))}
      </div>
    </>
  )
}

function LibraryError({ reduced, study, onRetry }: { reduced?: boolean; study?: boolean; onRetry(): void }) {
  return (
    <div className="read-error" role="alert">
      {reduced ? 'Couldn’t load reduced copies.' : study ? 'Couldn’t load your Study repertoires.' : 'Couldn’t read your repertoires.'}
      <button className="btn" onClick={onRetry}>
        Retry
      </button>
    </div>
  )
}

/** A Replace asked for on a repertoire's own page, opened once in its Study card. */
let replaceRequest: Slot | null = null

/** Opens the Replace step of a Study repertoire's card, as its menu does. Nothing is replaced yet. */
export function openReplace(slot: Slot): void {
  replaceRequest = slot
  navigate({ page: 'practice', color: null })
}

interface Props {
  tool: Tool
  color: Color
  files?: SlotInfo[]
  reduced: SlotInfo[]
  /** On the Reduce page: this side's repertoires saved in Study. */
  study?: SlotInfo[]
  refresh(): Promise<void>
}

function SlotCard({ tool, color, files, reduced, study, refresh }: Props) {
  const { busy, error, upload, cancel, clearError } = useSlotUpload(tool)
  const [dragging, setDragging] = useState(false)
  const [adding, setAdding] = useState(false)
  const [replace, setReplace] = useState<SlotInfo>()
  const close = () => {
    cancel()
    setAdding(false)
    setReplace(undefined)
  }
  useEffect(() => {
    const asked = replaceRequest
    if (!asked || tool !== 'practice' || asked.color !== color || !files) return
    replaceRequest = null
    const info = files.find((i) => (i.slot.id ?? null) === (asked.id ?? null))
    if (info) setReplace(info)
  }, [files, tool, color])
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
      if (files && file && !busy) {
        if (!replace) setAdding(true)
        void upload(color, { kind: 'file', file }, replace)
      }
    },
  }
  const panel = (
    <ImportPanel
      color={color}
      reduced={replace ? [] : reduced}
      busy={busy}
      error={error}
      replacing={!!replace}
      adding={adding}
      upload={(source) => void upload(color, source, replace)}
      cancel={close}
      clearError={clearError}
    />
  )
  const showPanel = files?.length === 0 || adding
  // On the Reduce page a side's Study repertoires come before its import options (Lichess openings and
  // the rest), after its own saved files. A side without any keeps the options first, as on Study.
  const studyList = !!study?.length && <StudyList files={study} disabled={!!busy || !!replace} />
  return (
    <section
      className={`card slot${dragging ? ' dragging' : ''}`}
      aria-label={`${sideName(color)} repertoires`}
      aria-busy={!!busy || !files}
      {...drop}
    >
      <header className="slot-head">
        <svg className="slot-king" viewBox="0 0 40 40" width="34" height="34" aria-hidden="true">
          <use href={`#op-${color}k`} />
        </svg>
        <h2>{sideName(color)}</h2>
        {!!files?.length && !replace && !busy && (
          <button className="btn small" aria-expanded={adding} onClick={() => (adding ? close() : setAdding(true))}>
            {adding ? 'Cancel' : '+ Add repertoire'}
          </button>
        )}
      </header>
      {files === undefined && (
        <p className="muted slot-loading" role="status">
          Loading…
        </p>
      )}
      {showPanel && !studyList && panel}
      {files?.map((info) => (
        <article key={info.slot.id ?? 'legacy'} className="saved-repertoire" aria-label={info.meta.fileName}>
          {replace && replace.slot.id === info.slot.id ? (
            <>
              <div className="replace-head">
                <strong>Replace {repertoireName(info.meta.fileName)}</strong>
                {!busy && (
                  <button className="link" autoFocus onClick={close}>
                    Cancel
                  </button>
                )}
              </div>
              {panel}
            </>
          ) : (
            <SavedFile
              info={info}
              tool={tool}
              disabled={!!busy || !!replace}
              onReplace={() => {
                close()
                setReplace(info)
              }}
              refresh={refresh}
            />
          )}
        </article>
      ))}
      {studyList}
      {showPanel && studyList && panel}
    </section>
  )
}

/** Study repertoires on the Reduce page. Each opens the same Reduce view as its Study card. */
function StudyList({ files, disabled }: { files: SlotInfo[]; disabled: boolean }) {
  const title = useId()
  return (
    <section className="study-list" aria-labelledby={title}>
      <h3 id={title}>From Study</h3>
      {files.map((info) => {
        const name = repertoireName(info.meta.fileName)
        return (
          <article key={info.slot.id ?? 'legacy'} className="saved-repertoire" aria-label={info.meta.fileName}>
            <div className="file-line">
              <span className="file-icon" aria-hidden="true">
                ♞
              </span>
              <div>
                <strong title={info.meta.fileName}>{name}</strong>
              </div>
            </div>
            <div className="row-actions">
              <button
                className="btn small primary"
                disabled={disabled}
                aria-label={'Reduce ' + name}
                onClick={() => navigate({ page: 'reduce', ...info.slot, editPractice: true })}
              >
                Reduce →
              </button>
            </div>
          </article>
        )
      })}
    </section>
  )
}

function SavedFile({
  info,
  tool,
  onReplace,
  disabled,
  refresh,
}: {
  info: SlotInfo
  tool: Tool
  onReplace(): void
  disabled: boolean
  refresh(): Promise<void>
}) {
  const [name, setName] = useState<string | null>(null)
  const [error, setError] = useState('')
  const { fileName, size, savedAt } = info.meta
  const fileDetails = [fileName]
  if (Number.isFinite(size) && size >= 0) fileDetails.push(formatSize(size))
  if (Number.isFinite(savedAt)) fileDetails.push(`Added ${timeAgo(savedAt)}`)
  const save = async () => {
    if (!name?.trim()) return
    try {
      await renameSlot(store(), tool, info.slot, name)
      await refresh()
      setName(null)
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <>
      {name === null ? (
        <div className="file-line">
          <span className="file-icon" aria-hidden="true">
            ♞
          </span>
          <div>
            <strong title={fileDetails.join(' · ')}>{repertoireName(fileName)}</strong>
          </div>
        </div>
      ) : (
        <form
          className="rename-form"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <input
            type="text"
            autoFocus
            aria-label="Repertoire name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button className="btn small primary" disabled={disabled || !name.trim()}>
            Save
          </button>
          <button
            type="button"
            className="link small"
            onClick={() => {
              setName(null)
              setError('')
            }}
          >
            Cancel
          </button>
        </form>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {tool === 'reduce' ? <ReviewLine info={info} /> : <PracticeLine info={info} />}
      {name === null && (
        <div className="row-actions">
          <button
            className="btn small primary"
            disabled={disabled}
            onClick={() => navigate({ page: tool, ...info.slot })}
          >
            {tool === 'practice' ? 'Study →' : info.review ? 'Continue →' : 'Review →'}
          </button>
          {tool === 'practice' && (
            <>
              <button className="btn small" disabled={disabled}
                onClick={() => navigate({ page: 'practice', ...info.slot, quiz: true })}>
                Practice
              </button>
              <button className="btn small" disabled={disabled}
                onClick={() => navigate({ page: 'reduce', ...info.slot, editPractice: true })}>
                Reduce
              </button>
              <button className="btn small" disabled={disabled} onClick={() => navigate({ page: 'games', ...info.slot })}>
                Review mistakes
              </button>
            </>
          )}
          <RepertoireMenu
            name={repertoireName(info.meta.fileName)}
            disabled={disabled}
            rename={() => setName(info.meta.fileName)}
            replace={onReplace}
            remove={async () => {
              try {
                if (await removeSlot(tool, info.slot)) await refresh()
              } catch (e) {
                setError((e as Error).message)
              }
            }}
          />
        </div>
      )}
    </>
  )
}

function ReviewLine({ info }: { info: SlotInfo }) {
  const r = info.review
  if (!r) return null
  const pct = r.branches ? (r.reviewed / r.branches) * 100 : 100
  return (
    <>
      <p className="slot-stats">
        {r.reviewed.toLocaleString()} of {plural(r.branches, 'position')} viewed · {r.lines.toLocaleString()} of{' '}
        {plural(r.originalLines, 'line')} kept
      </p>
      <div
        className="progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={r.branches}
        aria-valuenow={r.reviewed}
      >
        <div style={{ width: `${pct}%` }} />
      </div>
    </>
  )
}

/** A repertoire's Study counts in the library, as of its last save. */
export function PracticeLine({ info }: { info: SlotInfo }) {
  const s = info.practice
  if (!s) return null
  const c = countMoves(s, Date.now())
  // The repertoire's page counts the same deck: your own moves in its Study selection.
  const unit = 'moves' in s ? `${sideName(info.slot.color)} move` : 'line'
  return (
    <>
      <p className="slot-stats">
        <PracticeCounts counts={c} unit={unit} />
      </p>
      <LearnBar counts={c} />
    </>
  )
}

export function PracticeCounts({
  counts,
  unit = 'move',
}: {
  counts: ReturnType<typeof countMoves>
  /** Singular, such as "White move"; "line" for counts saved by older versions. */
  unit?: string
}) {
  const { total, learned, due, fresh } = counts
  if (fresh === total && total > 0) return plural(total, `new ${unit}`)
  return (
    <>
      {plural(total, unit)}
      {due > 0 && (
        <>
          {' '}
          · <span className="due-text">{due.toLocaleString()} due</span>
        </>
      )}
      {fresh > 0 && <> · {fresh.toLocaleString()} new</>}
      {learned > 0 && <> · {learned.toLocaleString()} up to date</>}
    </>
  )
}

/** Progress for the current practice selection. */
export function LearnBar({ counts }: { counts: { total: number; learned: number; due: number } }) {
  const t = counts.total || 1
  return (
    <div
      className="progress stacked"
      role="img"
      aria-label={`${counts.learned} of ${counts.total} up to date, ${counts.due} due`}
    >
      <div style={{ width: `${(counts.learned / t) * 100}%` }} />
      <div className="due" style={{ width: `${(counts.due / t) * 100}%` }} />
    </div>
  )
}
