import { Button, type ButtonProps } from '@mantine/core'
import { useEffect, useRef, type ComponentPropsWithoutRef } from 'react'

const keys = ['ArrowRight', 'ArrowDown', ' ', 'Enter']
const interactive = [
  'input', 'textarea', 'select', 'summary', 'a[href]', 'audio', 'video',
  '[role=radio]', '[role=switch]', '[role=checkbox]', '[role=slider]', '[role=textbox]',
  '[role=combobox]', '[role=listbox]', '[role=menu]', '[role=tablist]', '[role=spinbutton]',
  '.context', '.game-score', '.checked-games', '.departure-groups', '.review-filters', '.live-settings',
].join(',')

export function plainKey(event: KeyboardEvent) {
  return !event.defaultPrevented && !event.isComposing && event.keyCode !== 229 &&
    !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
}

/** After a choice by mouse or touch, the keyboard shortcuts go back to the page. */
export function releaseFocus(control: HTMLElement) {
  if (!control.matches(':focus-visible')) control.blur()
}

// Focus can move to Finish or a fresh move field before the player
// releases the key. Ignore just that key's repeats, even across unmounts.
function guardHeldKey(key: string) {
  const controller = new AbortController()
  const options = { capture: true, signal: controller.signal }
  window.addEventListener('keydown', e => {
    if (e.key !== key) return
    if (e.repeat) e.preventDefault()
    else controller.abort()
  }, options)
  window.addEventListener('keyup', e => {
    if (e.key === key) controller.abort()
  }, options)
  window.addEventListener('blur', () => controller.abort(), { signal: controller.signal })
}

function shortcut(event: KeyboardEvent, button: HTMLButtonElement) {
  if (!keys.includes(event.key) || !plainKey(event)) return
  const target = event.target instanceof Element ? event.target : document.activeElement
  if (target?.closest(interactive) || (target instanceof HTMLElement && target.isContentEditable)) return
  // Lists handle their own arrows. Space and Return belong to the focused
  // control, including native Space-on-release activation of Next itself.
  if ((event.key === ' ' || event.key === 'Enter') && target?.closest('button, [role=button]')) {
    if (target === button) {
      if (event.repeat) event.preventDefault()
      else guardHeldKey(event.key)
    }
    return
  }
  if (button.disabled || button.getAttribute('aria-disabled') === 'true' ||
      button.closest('[inert], [hidden]') || !button.getClientRects().length ||
      getComputedStyle(button).visibility !== 'visible') return
  if (document.querySelector('dialog[open]') && !button.closest('dialog[open]')) return
  // Chessground keeps hidden squares for reuse after a move.
  for (const el of document.querySelectorAll('.promote, cg-board .dragging, cg-board square.selected'))
    if (el.getClientRects().length) return
  event.preventDefault()
  if (event.repeat) return
  guardHeldKey(event.key)
  button.click()
}

type Props = ButtonProps & Omit<ComponentPropsWithoutRef<'button'>, keyof ButtonProps> & {
  suspended?: boolean
  positionKey?: string
}

/** Only a mounted, enabled Next owns the shortcut. Use its actual click
 * handler so that progress, comparisons and focus follow the same path. */
export function NextButton({ title = 'Next position', suspended, positionKey, ...props }: Props) {
  const ref = useRef<HTMLButtonElement>(null)
  const spaceAt = useRef<string | undefined>(undefined)
  useEffect(() => {
    if (suspended) return
    const handle = (event: KeyboardEvent) => {
      if (ref.current) shortcut(event, ref.current)
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [suspended])

  return (
    <Button {...props} ref={ref}
      aria-keyshortcuts="ArrowRight ArrowDown Space Enter"
      title={title + ' (→, ↓, Space or Enter)'}
      onKeyDown={e => {
        if (e.key === ' ' && !e.repeat) spaceAt.current = positionKey
      }}
      onKeyUp={e => {
        // Quiz or opted-in auto-advance may have moved on while Space was held.
        if (e.key === ' ' && spaceAt.current !== positionKey) e.preventDefault()
      }}
    />
  )
}
