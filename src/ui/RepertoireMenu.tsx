import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'

interface Props {
  name: string
  disabled: boolean
  rename(): void
  replace(): void
  remove(): void
}

export function RepertoireMenu({ name, disabled, rename, replace, remove }: Props) {
  const [open, setOpen] = useState(false)
  const menuId = useId()
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const startAtEnd = useRef(false)
  const actions = [
    { label: 'Rename', run: rename },
    { label: 'Replace…', run: replace },
    { label: 'Remove', run: remove, danger: true },
  ]

  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }
  const focus = (index: number) => {
    const items = menu.current?.querySelectorAll('button')
    if (items?.length) items[(index + items.length) % items.length].focus()
  }
  useLayoutEffect(() => {
    if (open) focus(startAtEnd.current ? -1 : 0)
  }, [open])
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      const target = event.target as Node
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])

  return (
    <div className="repertoire-menu">
      <button
        className="btn"
        ref={trigger}
        disabled={disabled}
        aria-label={`Manage ${name}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => {
          startAtEnd.current = false
          setOpen(!open)
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
          e.preventDefault()
          startAtEnd.current = e.key === 'ArrowUp'
          setOpen(true)
        }}
      >
        ⋯
      </button>
      {open && (
        <div ref={menu} id={menuId} role="menu" aria-label={`Manage ${name}`}>
          {actions.map(({ label, run, danger }, i) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={disabled}
              className={danger ? 'danger-text' : undefined}
              onClick={() => {
                close()
                run()
              }}
              onKeyDown={(e) => {
                if (e.key === 'Escape') close()
                else if (e.key === 'ArrowDown') focus(i + 1)
                else if (e.key === 'ArrowUp') focus(i - 1)
                else if (e.key === 'Home') focus(0)
                else if (e.key === 'End') focus(-1)
                else if (e.key === 'Tab') return setOpen(false)
                else return
                e.preventDefault()
              }}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
