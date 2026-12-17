import { useId, useState } from 'react'
import { preference, remember } from '../storage/reviewPrefs'
import { defaultEncounterLimit, encounterLimit, maxEncounterLimit } from './recent'

export function ComparisonMode({ recent, onChange, disabled }: {
  recent: boolean
  onChange(recent: boolean): void
  disabled?: boolean
}) {
  return (
    <div className="comparison-mode" role="group" aria-label="Comparison">
      {['Last few encounters', 'First departure'].map((label, i) => (
        <button type="button" key={label} disabled={disabled}
          aria-pressed={recent === (i === 0)} onClick={() => onChange(i === 0)}>
          {label}
        </button>
      ))}
    </div>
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
