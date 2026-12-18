import { Button, SegmentedControl, TextInput } from '@mantine/core'
import { useId, useState } from 'react'
import { Choice } from '../ui/Choice'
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
    <SegmentedControl className="comparison-mode" fullWidth aria-label="Comparison" disabled={disabled}
      data={['My deviations', 'Opponent deviations']} value={opponent ? 'Opponent deviations' : 'My deviations'}
      onChange={(shown) => onChange(shown === 'Opponent deviations')} />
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
    <details className="reply-settings" open={!collapsed}>
      <summary>Mistake check</summary>
      <Choice label="Your moves after the deviation" value={window} disabled={disabled} change={onChange}
        options={Array.from({ length: maxReplyWindow }, (_, i) => [i + 1, i + 1 + (i + 1 === defaultReplyWindow ? ' (default)' : '')] as const)} />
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
        <TextInput size="sm" id={id} type="number" inputMode="numeric" min={1} step={1} disabled={disabled}
          value={draft ?? limit} onChange={(e) => setDraft(e.target.value)} onBlur={apply}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            apply()
          }} />
        <Button size="sm" disabled={disabled} onClick={() => {
          setDraft(null)
          onChange(defaultEncounterLimit)
        }}>
          Use default
        </Button>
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
    <details>
      <summary>Advanced settings</summary>
      {encounters && <EncounterLimit {...encounters} disabled={disabled} />}
      {children}
    </details>
  )
}
