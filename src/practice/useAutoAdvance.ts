import { useEffectEvent, useLayoutEffect } from 'react'

// Each question owns its timer. Retire it during the same commit as a
// manual Next, including callbacks already queued when the answer changed.
export function useAutoAdvance(delay: number | null, advance: () => void) {
  const next = useEffectEvent(advance)
  useLayoutEffect(() => {
    if (delay === null) return
    let active = true
    const id = setTimeout(() => {
      if (active) next()
    }, delay)
    return () => {
      active = false
      clearTimeout(id)
    }
  }, [delay])
}
