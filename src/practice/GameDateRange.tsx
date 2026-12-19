import { RangeSlider, SegmentedControl, TextInput } from '@mantine/core'
import { useState } from 'react'
import { utcDay, type GameDates } from './gameSources'
import { lastDays, rangeOf, rangesWithin } from './reviewWindow'

const day = 86_400_000
const custom = 'custom'

/** Which dates count: a range that ends with the last game, or any two dates. */
export function GameDateRange({ bounds, dates, onChange }: {
  bounds: GameDates; dates: GameDates; onChange(dates: GameDates): void
}) {
  const range = rangeOf(dates, bounds)
  const [own, setOwn] = useState(false)
  // The games are compared again once the slider is let go, not at every day it passes.
  const [drag, setDrag] = useState<GameDates>()
  const shown = drag ?? dates
  const days = (date: string) => (Date.parse(date) - Date.parse(bounds.from)) / day
  const last = days(bounds.to)
  const at = ([from, to]: [number, number]): GameDates => {
    const date = (n: number) => utcDay(Date.parse(bounds.from) + n * day)
    return { from: date(from), to: date(to) }
  }
  const field = (end: keyof GameDates, label: string) => (
    <TextInput size="sm" type="date" aria-label={label} title={label + ' (UTC)'} required min={bounds.from} max={bounds.to}
      value={shown[end]} onChange={(e) => onChange({ ...dates, [end]: e.target.value })} />
  )
  if (!last) return null
  const open = own || range === undefined
  return (
    <div className="date-range">
      <SegmentedControl fullWidth aria-label="Dates that count" value={open ? custom : String(range)}
        data={[...rangesWithin(bounds).map(({ days, label }) => ({ value: String(days), label })), { value: custom, label: 'Custom' }]}
        onChange={(value) => {
          setOwn(value === custom)
          if (value !== custom) onChange(lastDays(Number(value), bounds))
        }} />
      {open && (
        <>
          <div className="date-fields">
            {field('from', 'From')}
            <span aria-hidden="true">–</span>
            {field('to', 'To')}
          </div>
          <RangeSlider size="sm" min={0} max={last} minRange={0} label={null} thumbFromLabel="From" thumbToLabel="To"
            thumbValueText={(n) => at([n, n]).from} value={[days(shown.from) || 0, days(shown.to) || last]}
            onChange={(value) => setDrag(at(value))}
            onChangeEnd={(value) => {
              setDrag(undefined)
              onChange(at(value))
            }} />
        </>
      )}
    </div>
  )
}
