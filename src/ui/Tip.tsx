import { useEffect, useRef, useState, type ReactNode } from 'react'
import './tip.css'

/**
 * A circled "!" that explains a setting. A mouse shows it while over it, the keyboard while it
 * has focus, and a tap or click toggles it. Escape, a tap elsewhere or moving away hides it. Its
 * text is announced when shown and isn't on the page otherwise. Place it in a positioned
 * element: the text opens below that element's start, so it stays on a narrow screen.
 */
export function Tip({ label, children }: { label: string; children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  // How the last press started: a mouse click keeps open what hovering opened.
  const press = useRef<string | null>(null)

  useEffect(() => {
    if (!open) return
    const away = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', key)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', key)
    }
  }, [open])

  return (
    <span
      className="tip"
      ref={root}
      onPointerEnter={(e) => e.pointerType === 'mouse' && setOpen(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && setOpen(false)}
    >
      <button
        type="button"
        className="tip-button"
        aria-label={label}
        aria-expanded={open}
        onPointerDown={(e) => (press.current = e.pointerType)}
        // Focus from the keyboard shows it; a press decides in its click.
        onFocus={() => press.current === null && setOpen(true)}
        onBlur={() => {
          press.current = null
          setOpen(false)
        }}
        onClick={() => {
          const pointer = press.current
          press.current = null
          setOpen((shown) => (pointer === 'mouse' ? true : !shown))
        }}
      >
        !
      </button>
      <span role="status" className="tip-live">
        {open && <span className="tip-text">{children}</span>}
      </span>
    </span>
  )
}
