import { Checkbox, ComboboxChevron, Input } from '@mantine/core'
import { useId, useState, type CSSProperties } from 'react'
import { releaseFocus } from '../ui/NextButton'

/** The chapters to study, in one row: what is picked, and a list to tick them in. Null is all of them. */
export function ChapterPicker({ titles, value, onChange }: {
  titles: string[]
  value: number[] | null
  onChange(value: number[] | null): void
}) {
  const id = useId()
  // Used when the list closes, so that ticking several doesn't restart the session each time.
  const [draft, setDraft] = useState<{ picked: number[] | null } | null>(null)
  const picked = draft ? draft.picked : value
  const toggle = (i: number) => {
    const next = titles.map((_, j) => j).filter((j) => (!picked || picked.includes(j)) !== (j === i))
    setDraft({ picked: next.length === titles.length ? null : next })
  }
  const summary = !picked ? `All ${titles.length}`
    : !picked.length ? 'None'
    : picked.length === 1 ? titles[picked[0]]
    : `${picked.length} of ${titles.length}`
  return (
    <div className="training-option chapters" style={{ anchorName: '--' + id } as CSSProperties}>
      <span id={id + '-label'}>Chapters</span>
      <Input component="button" type="button" pointer rightSection={<ComboboxChevron />} rightSectionPointerEvents="none"
        popoverTarget={id} title={summary} id={id + '-button'} aria-labelledby={`${id}-label ${id}-button`}>{summary}</Input>
      <div id={id} popover="auto" className="menu chapter-list" role="group" aria-labelledby={id + '-label'}
        style={{ positionAnchor: '--' + id } as CSSProperties}
        onClick={(e) => releaseFocus(e.target as HTMLElement)}
        onBeforeToggle={(e) => {
          if (e.newState === 'open') return setDraft({ picked: value })
          setDraft(null)
          if (String(picked) !== String(value)) onChange(picked)
        }}>
        <Checkbox className="chapter-all" label="All chapters" checked={!picked} indeterminate={!!picked?.length}
          onChange={() => setDraft({ picked: picked ? null : [] })} />
        {titles.map((title, i) => (
          <Checkbox key={i} label={title} checked={!picked || picked.includes(i)} onChange={() => toggle(i)} />
        ))}
      </div>
    </div>
  )
}
