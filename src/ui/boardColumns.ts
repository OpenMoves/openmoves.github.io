import { useLayoutEffect, useSyncExternalStore, type RefObject } from 'react'

/** boardLayout.css's breakpoint: from here on a board page has a column on each side of the board. */
const WIDE = '(min-width: 1000px)'

function subscribe(change: () => void) {
  if (typeof matchMedia !== 'function') return () => {}
  const query = matchMedia(WIDE)
  query.addEventListener('change', change)
  return () => query.removeEventListener('change', change)
}
const wide = () => typeof matchMedia === 'function' && matchMedia(WIDE).matches

/** Whether the page has the three-column board layout, for parts that move between columns. */
export function useWideLayout(): boolean {
  return useSyncExternalStore(subscribe, wide, () => false)
}

/**
 * Publishes a sticky column's height as --sticky-height, so its `top` can stop it early enough
 * for its last row to stay on screen when it is taller than the window.
 */
export function useStickyHeight(column: RefObject<HTMLElement | null>, active = true) {
  useLayoutEffect(() => {
    const el = column.current
    if (!el || !active || typeof ResizeObserver === 'undefined') return
    const measure = () => el.style.setProperty('--sticky-height', el.offsetHeight + 'px')
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    measure()
    return () => {
      observer.disconnect()
      el.style.removeProperty('--sticky-height')
    }
  }, [column, active])
}
