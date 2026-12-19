import { useMediaQuery } from '@mantine/hooks'
import { useLayoutEffect, type RefObject } from 'react'

/**
 * Whether the page has the three-column board layout, for parts that move between columns:
 * from boardLayout.css's breakpoint on, with a column on each side of the board.
 */
export function useWideLayout(): boolean {
  return useMediaQuery('(min-width: 1000px)', false, { getInitialValueInEffect: false })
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
