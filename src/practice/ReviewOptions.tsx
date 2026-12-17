import { useId, useState } from 'react'
import { preference, remember } from '../storage/reviewPrefs'
import { defaultReplyWindow, maxReplyWindow, MISTAKE_CP, replyWindow } from './opponentDeviations'
import { defaultEncounterLimit, encounterLimit, maxEncounterLimit } from './recent'

/** With `onOpponent`, a third choice looks at your opponents' deviations instead. */
export function ComparisonMode({ recent, onChange, disabled, opponent, onOpponent }: {
  recent: boolean
  onChange(recent: boolean): void
  disabled?: boolean
  opponent?: boolean
  onOpponent?(): void
}) {
  return (
    <div className="comparison-mode" role="group" aria-label="Comparison" data-modes={onOpponent ? 3 : undefined}>
      {['Last few encounters', 'First departure'].map((label, i) => (
        <button type="button" key={label} disabled={disabled}
          aria-pressed={!opponent && recent === (i === 0)} onClick={() => onChange(i === 0)}>
          {label}
        </button>
      ))}
      {onOpponent && (
        <button type="button" disabled={disabled} aria-pressed={!!opponent} onClick={onOpponent}>
          Opponent deviations
        </button>
      )}
    </div>
  )
}

export interface ReplyWindowSetting {
  window: number
  onChange(window: number): void
}

export function useReplyWindow(): ReplyWindowSetting {
  const [window, setWindow] = useState(() => replyWindow(Number(preference('replyWindow'))))
  function onChange(value: number) {
    const next = replyWindow(value)
    setWindow(next)
    remember('replyWindow', next === defaultReplyWindow ? null : String(next))
  }
  return { window, onChange }
}

export function ReplyWindowSettings({ window, onChange, disabled, collapsed }: ReplyWindowSetting & {
  disabled?: boolean
  /** Start closed, to keep results compact. */
  collapsed?: boolean
}) {
  const help = useId()
  return (
    <details className="encounter-settings reply-settings" open={!collapsed}>
      <summary>Mistake check</summary>
      <label className="training-option">
        Your moves after the deviation
        <select disabled={disabled} value={window} aria-describedby={help} onChange={e => onChange(Number(e.target.value))}>
          {Array.from({ length: maxReplyWindow }, (_, i) => (
            <option key={i + 1} value={i + 1}>{i + 1}{i + 1 === defaultReplyWindow ? ' (default)' : ''}</option>
          ))}
        </select>
      </label>
      <p className="muted small" id={help}>
        Only your own moves, not your opponent’s, including any back in your repertoire. A mistake is more
        than {MISTAKE_CP / 100} pawn worse than Stockfish’s best, or a missed or allowed forced mate.
      </p>
    </details>
  )
}

export interface EncounterSetting {
  limit: number
  onChange(limit: number): void
}

export function useEncounterSetting(): EncounterSetting {
  const [limit, setLimit] = useState(() => encounterLimit(Number(preference('encounters'))))
  function onChange(value: number) {
    const next = encounterLimit(value)
    setLimit(next)
    remember('encounters', next === defaultEncounterLimit ? null : String(next))
  }
  return { limit, onChange }
}

export function EncounterSettings({ limit, onChange, disabled }: EncounterSetting & { disabled?: boolean }) {
  const help = useId()
  return (
    <details className="encounter-settings">
      <summary>Advanced settings</summary>
      <label className="training-option">
        Encounters per position
        <select disabled={disabled} value={limit} aria-describedby={help} onChange={e => onChange(Number(e.target.value))}>
          {Array.from({ length: maxEncounterLimit }, (_, i) => <option key={i + 1}>{i + 1}</option>)}
        </select>
      </label>
      <p className="muted small" id={help}>Count your latest turns, including moves in prep. If you played fewer, all count.</p>
    </details>
  )
}
