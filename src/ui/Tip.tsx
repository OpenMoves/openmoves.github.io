import { useId, useRef, type CSSProperties, type ReactNode } from 'react'
import './tip.css'

/** A circled "!" that explains a setting while it is pointed at or focused, or after a tap. */
export function Tip({ label, children }: { label: string; children: ReactNode }) {
  const id = useId()
  const tip = useRef<HTMLSpanElement>(null)
  const show = () => void tip.current?.togglePopover(true)
  const hide = () => void tip.current?.togglePopover(false)
  return (
    <>
      <button type="button" className="tip-button" aria-label={label} aria-describedby={id} style={{ anchorName: '--' + id } as CSSProperties}
        onClick={show} onFocus={show} onBlur={hide} onMouseEnter={show} onMouseLeave={hide}>!</button>
      <span ref={tip} id={id} popover="auto" className="tip-text" style={{ positionAnchor: '--' + id } as CSSProperties}>{children}</span>
    </>
  )
}
