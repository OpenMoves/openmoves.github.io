import { Button, SegmentedControl, TextInput } from '@mantine/core'
import { useId, useState, type ReactNode } from 'react'
import { Choice } from '../ui/Choice'
import { preference, remember } from '../storage/reviewPrefs'
import { defaultReplyWindow, defaultScoreDepth, maxReplyWindow, replyWindow, scoreDepth } from './opponentDeviations'
import { defaultEncounterLimit, encounterLimit } from './recent'

/** My deviations or Opponent deviations: the same review, of different positions. */
export function ComparisonMode({ opponent, onChange }: { opponent: boolean; onChange(opponent: boolean): void }) {
  return (
    <SegmentedControl className="comparison-mode" fullWidth aria-label="Comparison"
      data={['My deviations', 'Opponent deviations']} value={opponent ? 'Opponent deviations' : 'My deviations'}
      onChange={(shown) => onChange(shown === 'Opponent deviations')} />
  )
}

interface NumberSetting {
  value: number
  onChange(value: number): void
}

/** A number in Review's preferences, always in range (`clamp`), and not stored while it's the default. */
function useStoredNumber(key: string, clamp: (value: number) => number, fallback: number): NumberSetting {
  const [value, setValue] = useState(() => clamp(Number(preference(key))))
  function onChange(input: number) {
    const next = clamp(input)
    setValue(next)
    remember(key, next === fallback ? null : String(next))
  }
  return { value, onChange }
}

export const useReplyWindow = () => useStoredNumber('replyWindow', replyWindow, defaultReplyWindow)
/** Stockfish's depth for scoring your moves after opponent deviations. */
export const useScoreDepth = () => useStoredNumber('scoreDepth', scoreDepth, defaultScoreDepth)
export const useEncounterSetting = () => useStoredNumber('encounters', encounterLimit, defaultEncounterLimit)

export function ReplyWindowSettings({ value, onChange }: NumberSetting) {
  return (
    <details className="reply-settings" open>
      <summary>Mistake check</summary>
      <Choice label="Your moves after the deviation" value={value} change={onChange}
        options={Array.from({ length: maxReplyWindow }, (_, i) => [i + 1, i + 1 + (i + 1 === defaultReplyWindow ? ' (default)' : '')] as const)} />
    </details>
  )
}

/**
 * How many of the latest encounters of each position count, in both modes: any whole number.
 * A typed number applies when you leave the field or press Enter, since it compares the games again.
 */
function EncounterLimit({ value: limit, onChange }: NumberSetting) {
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
        <TextInput size="sm" id={id} type="number" inputMode="numeric" min={1} step={1}
          value={draft ?? limit} onChange={(e) => setDraft(e.target.value)} onBlur={apply}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            apply()
          }} />
        <Button size="sm" onClick={() => {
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
export function AdvancedSettings({ encounters, children }: { encounters: NumberSetting; children: ReactNode }) {
  return (
    <details>
      <summary>Advanced settings</summary>
      <EncounterLimit {...encounters} />
      {children}
    </details>
  )
}
