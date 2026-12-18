import { CloseButton } from '@mantine/core'
import { useEffect, useId, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/**
 * Every dialog: a title, the content (`children`) and buttons (`actions`). It opens when mounted
 * and gives focus back when it goes; `data-autofocus` marks what takes the focus. A question can only be answered by its buttons or Escape;
 * others also close by ✕ or a click outside.
 */
export function Dialog({ title, className = '', question, describedBy, actions, onClose, children }: {
  title: ReactNode
  className?: string
  question?: boolean
  describedBy?: string
  actions?: ReactNode
  onClose(): void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const id = useId()
  useEffect(() => {
    const dialog = ref.current!
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    dialog.showModal()
    dialog.querySelector<HTMLElement>('[data-autofocus]')?.focus()
    return () => {
      dialog.close()
      opener?.focus()
    }
    // Opens once; later steps move focus themselves.
  }, [])
  return createPortal(
    <dialog ref={ref} className={`dialog ${question ? 'ask' : ''} ${className}`} aria-labelledby={id} aria-describedby={describedBy}
      // One dialog can open another: React passes events up to the first, which must ignore them.
      onCancel={(e) => {
        e.stopPropagation()
        e.preventDefault()
        onClose()
      }}
      // A second Escape in a row closes it without asking first.
      onClose={(e) => {
        e.stopPropagation()
        if (!e.currentTarget.open) onClose()
      }}
      onClick={(e) => {
        e.stopPropagation()
        if (!question && e.target === ref.current) onClose()
      }}>
      <div className="dialog-inner">
        <header className="dialog-head">
          <h2 id={id}>{title}</h2>
          {!question && <CloseButton aria-label="Close" onClick={onClose} />}
        </header>
        {question ? <div className="ask-body">{children}</div> : children}
        {actions && <footer className="dialog-foot">{actions}</footer>}
      </div>
    </dialog>,
    document.body,
  )
}
