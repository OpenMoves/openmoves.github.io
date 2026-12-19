import { Button } from '@mantine/core'
import type { ReactNode } from 'react'
import { NextButton, usePageKeys } from './NextButton'
import { ProgressBar } from './ProgressBar'

/**
 * Previous (P) and Next under the board, with where you are between them, such as "Position 2 of 5",
 * and how far that is (`done` of `total`).
 * Until a quiz question is answered right, Next is `plain`: not the green button, and without its keys.
 * Without `onPrev` or `onNext` there is nowhere to go that way; the button keeps the focus.
 */
export function PositionNav({ label, done, total, positionKey, suspended, plain, onPrev, onNext }: {
  label: ReactNode; done: number; total: number; positionKey?: string; suspended?: boolean; plain?: boolean; onPrev?(): void; onNext?(): void
}) {
  usePageKeys((key, event) => {
    if (key === 'p' && !suspended && !event.repeat) onPrev?.()
  })
  return (
    <div className="nav">
      <div className="position-nav">
        <Button aria-label="Previous position" title="Previous position (P)" aria-keyshortcuts="P" data-disabled={!onPrev || undefined}
          aria-disabled={!onPrev} onClick={onPrev}>
          ← Prev
        </Button>
        <strong aria-live="polite">{label}</strong>
        <NextButton positionKey={positionKey} suspended={suspended || plain} variant={onNext && !plain ? 'filled' : 'default'} aria-label="Next position"
          data-disabled={!onNext || undefined} aria-disabled={!onNext} onClick={onNext}>
          Next →
        </NextButton>
      </div>
      <ProgressBar label="Positions viewed" value={done} max={total} />
    </div>
  )
}
