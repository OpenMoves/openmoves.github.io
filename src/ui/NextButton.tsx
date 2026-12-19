import { Button, type ButtonProps } from '@mantine/core'
import { useEffect, useEffectEvent, useRef, type ComponentPropsWithoutRef } from 'react'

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

/**
 * The key pressed, letters in lower case, or null when it isn't for the page: it belongs to a
 * field, list or dialog, or a piece is being moved.
 */
function pageKey(event: KeyboardEvent): string | null {
  if (!plainKey(event)) return null
  const target = event.target instanceof Element ? event.target : document.activeElement
  if (target?.closest(interactive) || (target instanceof HTMLElement && target.isContentEditable)) return null
  // Chessground keeps hidden squares for reuse after a move.
  for (const el of document.querySelectorAll('dialog[open], .promote, cg-board .dragging')) if (el.getClientRects().length) return null
  return event.key.length === 1 ? event.key.toLowerCase() : event.key
}

/** The page's own keys (see pageKey), while this is on screen. */
export function usePageKeys(handle: (key: string, event: KeyboardEvent) => void) {
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const key = pageKey(event)
    if (key) handle(key, event)
  })
  useEffect(() => {
    const handler = (event: KeyboardEvent) => onKey(event)
    window.addEventListener('keydown', handler)
    return () => window.removeEventListener('keydown', handler)
  }, [])
}

/** The button last pressed by mouse or touch. It keeps the focus, but Space and Enter aren't meant for it. */
let pressed: Element | null = null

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

function shortcut(key: string, event: KeyboardEvent, button: HTMLButtonElement) {
  if (![' ', 'Enter', 'n'].includes(key)) return
  // Space and Return belong to a button focused by keyboard, including native
  // Space-on-release activation of Next itself.
  const focused = event.target instanceof Element ? event.target.closest<HTMLElement>('button, [role=button]') : null
  if (focused && key !== 'n') {
    if (focused === button) {
      if (event.repeat) event.preventDefault()
      else guardHeldKey(event.key)
      return
    }
    if (focused !== pressed) return
  }
  if (button.disabled || button.getAttribute('aria-disabled') === 'true' ||
      button.closest('[inert], [hidden]') || !button.getClientRects().length ||
      getComputedStyle(button).visibility !== 'visible') return
  for (const el of document.querySelectorAll('cg-board square.selected')) if (el.getClientRects().length) return
  event.preventDefault()
  if (event.repeat) return
  focused?.blur()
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
  usePageKeys((key, event) => {
    if (!suspended && ref.current) shortcut(key, event, ref.current)
  })
  useEffect(() => {
    const press = (event: PointerEvent) => {
      pressed = event.target instanceof Element ? event.target.closest('button, [role=button]') : null
    }
    const tab = (event: KeyboardEvent) => {
      if (event.key === 'Tab') pressed = null
    }
    window.addEventListener('pointerdown', press, true)
    window.addEventListener('keydown', tab, true)
    return () => {
      window.removeEventListener('pointerdown', press, true)
      window.removeEventListener('keydown', tab, true)
    }
  }, [])

  return (
    <Button {...props} ref={ref}
      aria-keyshortcuts="Space Enter N"
      title={title + ' (Space, Enter or N)'}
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
