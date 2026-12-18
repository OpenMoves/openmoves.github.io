import { Button } from '@mantine/core'
import { useId, type CSSProperties } from 'react'

/** The browser opens it, closes it on Escape or a click elsewhere, and gives the focus back. */
export function RepertoireMenu({ name, disabled, rename, duplicate, replace, remove }: {
  name: string
  disabled: boolean
  rename(): void
  duplicate?(): void
  replace?(): void
  remove?(): void
}) {
  const id = useId()
  return (
    <>
      <Button size="sm" className="repertoire-menu" disabled={disabled} popoverTarget={id} style={{ anchorName: '--' + id } as CSSProperties}
        aria-label={`Manage ${name}`}>⋯</Button>
      <div id={id} popover="auto" className="menu" style={{ positionAnchor: '--' + id } as CSSProperties}
        onClick={(e) => e.currentTarget.hidePopover()}>
        <button onClick={rename}>Rename</button>
        {duplicate && <button onClick={duplicate}>Duplicate</button>}
        {replace && <button onClick={replace}>Replace…</button>}
        {remove && <button className="danger-text" onClick={remove}>Remove</button>}
      </div>
    </>
  )
}
