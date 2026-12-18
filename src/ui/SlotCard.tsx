import { Button, TextInput } from '@mantine/core'
import { useEffect, useState, type DragEvent } from 'react'
import { PieceIcon } from '../board/TrainingBoard'
import { duplicateReduce, removeSlot, resetToStudy, useSlotInfos, useSlotUpload } from '../pages/actions'
import type { Color } from '../pgn/types'
import { countMoves } from '../practice/srs'
import { navigate } from '../router'
import type { Slot } from '../storage/keys'
import { renameSlot, SIDES, store, type SlotInfo, type Tool } from '../storage/slots'
import { ImportPanel } from './ImportPanel'
import { ProgressBar } from './ProgressBar'
import { RepertoireMenu } from './RepertoireMenu'
import { formatSize, plural, repertoireName, sideName, timeAgo } from './format'

export function RepertoireLibrary({ tool, library }: { tool: Tool; library: ReturnType<typeof useSlotInfos> }) {
  const { infos, failed, refresh } = library
  const reduced = useSlotInfos(tool === 'practice' ? 'reduce' : null)
  if (failed)
    return (
      <LibraryError
        onRetry={() => {
          void refresh()
          if (reduced.failed) void reduced.refresh()
        }}
      />
    )
  return (
    <>
      {reduced.failed && <LibraryError reduced onRetry={reduced.refresh} />}
      <div className="slots">
        {SIDES.map((color) => (
          <SlotCard
            key={color}
            tool={tool}
            color={color}
            files={infos?.filter((i) => i.slot.color === color)}
            reduced={reduced.infos?.filter((i) => i.tool === 'reduce' && i.slot.color === color) ?? []}
            refresh={refresh}
          />
        ))}
      </div>
    </>
  )
}

function LibraryError({ reduced, onRetry }: { reduced?: boolean; onRetry(): void }) {
  return (
    <div className="read-error" role="alert">
      {reduced ? 'Couldn’t load reduced copies.' : 'Couldn’t read your repertoires.'}
      <Button onClick={onRetry}>
        Retry
      </Button>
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
  refresh(): Promise<void>
}

function SlotCard({ tool, color, files, reduced, refresh }: Props) {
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
  return (
    <section
      className={`card slot${dragging ? ' dragging' : ''}`}
      aria-label={`${sideName(color)} repertoires`}
      aria-busy={!!busy || !files}
      {...drop}
    >
      <header className="slot-head">
        <div className="slot-king"><PieceIcon color={color} piece="k" /></div>
        <h2>{sideName(color)}</h2>
        {!!files?.length && !replace && !busy && (
          <Button size="sm" aria-expanded={adding} onClick={() => (adding ? close() : setAdding(true))}>
            {adding ? 'Cancel' : '+ Add repertoire'}
          </Button>
        )}
      </header>
      {files === undefined && (
        <p className="muted slot-loading" role="status">
          Loading…
        </p>
      )}
      {showPanel && panel}
      {files?.map((info) => (
        <article key={info.tool + (info.slot.id ?? 'legacy')} className="saved-repertoire" aria-label={info.meta.fileName}>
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
    </section>
  )
}

function FileLine({ name, title, unsaved }: { name: string; title: string; unsaved?: boolean }) {
  return (
    <div className="file-line">
      <span className="file-icon" aria-hidden="true">♞</span>
      <strong title={title}>
        {name}
        {unsaved && <span className="unsaved"> (Unsaved)</span>}
      </strong>
    </div>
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
  /** The page it is shown on. */
  tool: Tool
  onReplace(): void
  disabled: boolean
  refresh(): Promise<void>
}) {
  const [name, setName] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [copying, setCopying] = useState(false)
  // On the Reduce page, repertoires that are in Study can be changed, and only Study replaces or removes them.
  const inStudy = info.tool === 'practice'
  const unsaved = tool === 'reduce' && info.unsaved
  const { fileName, size, savedAt } = info.meta
  const fileDetails = [fileName]
  if (Number.isFinite(size) && size >= 0) fileDetails.push(formatSize(size))
  if (Number.isFinite(savedAt)) fileDetails.push(`Added ${timeAgo(savedAt)}`)
  /** Shows the list again once the repertoire was changed. False: the question was cancelled. */
  const change = async (action: Promise<boolean>) => {
    try {
      if (await action) await refresh()
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const save = async () => {
    if (!name?.trim()) return
    try {
      await renameSlot(store(), info.tool, info.slot, name)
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
        <FileLine name={repertoireName(fileName)} title={fileDetails.join(' · ')} unsaved={unsaved} />
      ) : (
        <form
          className="rename-form"
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
        >
          <TextInput
            autoFocus
            aria-label="Repertoire name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <Button type="submit" variant="filled" disabled={disabled || !name.trim()}>
            Save
          </Button>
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
          <Button
            size="sm" variant="filled"
            disabled={disabled}
            onClick={() => navigate({ page: tool, ...info.slot, ...(tool === 'reduce' && inStudy && { editPractice: true }) })}
          >
            {tool === 'practice' ? 'Study →' : 'Reduce →'}
          </Button>
          {tool === 'reduce' && (
            <Button size="sm" disabled={disabled} loading={copying} onClick={() => {
              setCopying(true)
              void change(duplicateReduce(info)).finally(() => setCopying(false))
            }}>
              Duplicate
            </Button>
          )}
          {inStudy && unsaved && (
            <Button size="sm" disabled={disabled} title="Go back to the version in Study" onClick={() => void change(resetToStudy(info))}>
              Reset
            </Button>
          )}
          {tool === 'practice' && (
            <>
              <Button size="sm" disabled={disabled} onClick={() => navigate({ page: 'games', ...info.slot })}>
                Review mistakes
              </Button>
              <Button size="sm" disabled={disabled}
                onClick={() => navigate({ page: 'reduce', ...info.slot, editPractice: true })}>
                Reduce
              </Button>
            </>
          )}
          <RepertoireMenu
            name={repertoireName(info.meta.fileName)}
            disabled={disabled}
            rename={() => setName(info.meta.fileName)}
            replace={tool === info.tool ? onReplace : undefined}
            remove={tool === info.tool ? () => void change(removeSlot(tool, info.slot)) : undefined}
          />
        </div>
      )}
    </>
  )
}

function ReviewLine({ info }: { info: SlotInfo }) {
  const r = info.review
  return (
    <>
      <p className="slot-stats">
        {r ? `${r.reviewed.toLocaleString()} of ${plural(r.branches, 'position')} viewed · ${r.lines.toLocaleString()} of ${plural(r.originalLines, 'line')} kept`
          : 'Not started'}
      </p>
      <ProgressBar label="Positions viewed" value={r?.reviewed ?? 0} max={r?.branches ?? 1} />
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
