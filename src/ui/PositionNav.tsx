import { Button } from '@mantine/core'
import type { ReactNode } from 'react'
import { NextButton, usePageKeys } from './NextButton'

/**
 * Previous (P) and Next under the board, with where you are between them, such as "Position 2 of 5".
 * Without `onPrev` or `onNext` there is nowhere to go that way; the button keeps the focus.
 */
export function PositionNav({ label, positionKey, suspended, onPrev, onNext }: {
  label: ReactNode; positionKey?: string; suspended?: boolean; onPrev?(): void; onNext?(): void
}) {
  usePageKeys((key, event) => {
    if (key === 'p' && !suspended && !event.repeat) onPrev?.()
  })
  return (
    <div className="position-nav">
      <Button aria-label="Previous position" title="Previous position (P)" aria-keyshortcuts="P" data-disabled={!onPrev || undefined}
        aria-disabled={!onPrev} onClick={onPrev}>
        ← Prev
      </Button>
      <strong aria-live="polite">{label}</strong>
      <NextButton positionKey={positionKey} suspended={suspended} variant={onNext ? 'filled' : 'default'} aria-label="Next position"
        data-disabled={!onNext || undefined} aria-disabled={!onNext} onClick={onNext}>
        Next →
      </NextButton>
    </div>
  )
}
