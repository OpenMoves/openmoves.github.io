import { useId, useState } from 'react'
import { preference, remember } from '../storage/reviewPrefs'
import { defaultReplyWindow, defaultScoreDepth, maxReplyWindow, replyWindow, scoreDepth } from './opponentDeviations'
import { defaultEncounterLimit, encounterLimit } from './recent'

/** My deviations or Opponent deviations: the same review, of different positions. */
export function ComparisonMode({ opponent, onChange, disabled }: {
  opponent: boolean
  onChange(opponent: boolean): void
  disabled?: boolean
}) {
  return (
    <div className="comparison-mode" role="group" aria-label="Comparison">
      {['My deviations', 'Opponent deviations'].map((label, i) => (
        <button type="button" key={label} disabled={disabled} aria-pressed={opponent === (i === 1)} onClick={() => onChange(i === 1)}>
          {label}
        </button>
      ))}
    </div>
  )
}

export interface ReplyWindowSetting {
  window: number
  onChange(window: number): void
}

/** A number in Review's preferences, always in range (`clamp`), and not stored while it's the default. */
function useStoredNumber(key: string, clamp: (value: number) => number, fallback: number): [number, (value: number) => void] {
  const [value, setValue] = useState(() => clamp(Number(preference(key))))
  function onChange(input: number) {
    const next = clamp(input)
    setValue(next)
    remember(key, next === fallback ? null : String(next))
  }
  return [value, onChange]
}

export function useReplyWindow(): ReplyWindowSetting {
  const [window, onChange] = useStoredNumber('replyWindow', replyWindow, defaultReplyWindow)
  return { window, onChange }
}

export function ReplyWindowSettings({ window, onChange, disabled, collapsed }: ReplyWindowSetting & {
  disabled?: boolean
  /** Start closed, to keep results compact. */
  collapsed?: boolean
}) {
  return (
    <details className="encounter-settings reply-settings" open={!collapsed}>
      <summary>Mistake check</summary>
      <label className="training-option">
        Your moves after the deviation
        <select disabled={disabled} value={window} onChange={e => onChange(Number(e.target.value))}>
          {Array.from({ length: maxReplyWindow }, (_, i) => (
            <option key={i + 1} value={i + 1}>{i + 1}{i + 1 === defaultReplyWindow ? ' (default)' : ''}</option>
          ))}
        </select>
      </label>
    </details>
  )
}

/** Stockfish's depth for scoring your moves after opponent deviations. */
export function useScoreDepth() {
  const [depth, onChange] = useStoredNumber('scoreDepth', scoreDepth, defaultScoreDepth)
  return { depth, onChange }
}

export interface EncounterSetting {
  limit: number
  onChange(limit: number): void
}

export function useEncounterSetting(): EncounterSetting {
  const [limit, onChange] = useStoredNumber('encounters', encounterLimit, defaultEncounterLimit)
  return { limit, onChange }
}

export function EncounterSettings({ limit, onChange, disabled }: EncounterSetting & { disabled?: boolean }) {
  return <AdvancedSettings encounters={{ limit, onChange }} disabled={disabled} />
}

/**
 * How many of the latest encounters of each position count, in both modes: any whole number.
 * A typed number applies when you leave the field or press Enter, since it compares the games again.
 */
function EncounterLimit({ limit, onChange, disabled }: EncounterSetting & { disabled?: boolean }) {
  const id = useId()
  // What you are typing, until it applies.
  const [draft, setDraft] = useState<string | null>(null)
  function apply() {
    if (draft === null) return
    const value = Number(draft)
    if (Number.isSafeInteger(value) && value >= 1 && value !== limit) onChange(value)
    setDraft(null)
  }
  return (
    <div className="training-option encounter-limit">
      <label htmlFor={id}>Encounters per position <span className="muted">(default {defaultEncounterLimit})</span></label>
      <span className="encounter-input">
        <input id={id} type="number" inputMode="numeric" min={1} step={1} disabled={disabled}
          value={draft ?? limit} onChange={(e) => setDraft(e.target.value)} onBlur={apply}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            apply()
          }} />
        <button type="button" className="btn small" disabled={disabled} onClick={() => {
          setDraft(null)
          onChange(defaultEncounterLimit)
        }}>
          Use default
        </button>
      </span>
    </div>
  )
}

/** One Advanced settings: encounters per position (both modes), then the page's own. */
export function AdvancedSettings({ encounters, disabled, children }: {
  encounters?: EncounterSetting
  disabled?: boolean
  children?: React.ReactNode
}) {
  return (
    <details className="encounter-settings">
      <summary>Advanced settings</summary>
      {encounters && <EncounterLimit {...encounters} disabled={disabled} />}
      {children}
    </details>
  )
}
