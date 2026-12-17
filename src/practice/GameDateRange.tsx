import { useId, useRef, type PointerEvent } from 'react'
import { plural } from '../ui/format'
import { gameRange, utcDay, type GameDates, type GameQuery } from './gameSources'

type Endpoint = keyof GameDates
type Track = NonNullable<ReturnType<typeof gameRange>['track']>

interface Props {
  query: GameQuery
  bounds: GameDates | null
  range: ReturnType<typeof gameRange>
  disabled: boolean
  onChange(query: GameQuery): void
  /** Saved accounts also support minute-level filters within each day. */
  times?: GameDates
  onTime?(times: GameDates): void
}

export function GameDateRange({ query, bounds, range: { track, error }, disabled, onChange, times, onTime }: Props) {
  const rule = useId()
  const oneDay = bounds !== null && bounds.from === bounds.to
  return (
    <>
      <div className="game-query">
        {(['from', 'to'] as const).map((field) => (
          <label key={field}>
            {field === 'from' ? 'From' : 'To'}
            <input
              type="date"
              min={bounds?.from}
              max={bounds?.to ?? utcDay(Date.now())}
              value={query[field]}
              aria-describedby={rule}
              onChange={(e) => onChange({ ...query, [field]: e.target.value })}
              disabled={disabled || oneDay}
              required
            />
          </label>
        ))}
      </div>
      {times && (
        <div className="game-query">
          {(['from', 'to'] as const).map((field) => (
            <label key={field}>
              {field === 'from' ? 'From time (UTC)' : 'To time (UTC)'}
              <input type="time" value={times[field]} disabled={disabled} required
                onChange={(e) => onTime?.({ ...times, [field]: e.target.value })} />
            </label>
          ))}
        </div>
      )}
      <div className="game-dates">
        {bounds && (
          <>
            <div className="game-summary">
              <span role="status">
                {oneDay
                  ? times ? 'One day' : 'Public games on one day only'
                  : track && plural(track.to - track.from + 1, 'day') + ' selected'}
              </span>
              {(query.from !== bounds.from || query.to !== bounds.to || (times && (times.from !== '00:00' || times.to !== '23:59'))) && (
                <button type="button" className="link" disabled={disabled} onClick={() => {
                  onChange({ ...query, ...bounds })
                  onTime?.({ from: '00:00', to: '23:59' })
                }}>
                  Full history
                </button>
              )}
            </div>
            {track && track.max > 0 && (
              <DateSlider query={query} track={track} onChange={onChange} rule={rule} disabled={disabled} />
            )}
            <div id={rule + '-bounds'} className="game-summary muted">
              <span>First game · {bounds.from}</span>
              <span>Last game · {bounds.to}</span>
            </div>
          </>
        )}
        <p className="muted" id={rule}>
          {query.provider === 'lichess' ? 'Game start' : 'Game end'}{times ? ' in UTC, both minutes included.' : ' dates in UTC, both days included.'}
          {bounds && !times && ' History includes both colors.'}
        </p>
        {error && (query.from || query.to || bounds) && <p className="error" role="alert">{error}</p>}
      </div>
    </>
  )
}

// Leave room for both targets even when the two dates are identical. Native
// ranges handle keyboard and assistive input. Pointer input shares one rail.
function DateSlider({ query, track, disabled, onChange, rule }: Pick<Props, 'query' | 'disabled' | 'onChange'> & {
  rule: string
  track: Track
}) {
  const scale = useRef<HTMLDivElement>(null)
  const start = useRef<HTMLInputElement>(null)
  const end = useRef<HTMLInputElement>(null)
  const drag = useRef<{ id: number; field: Endpoint; offset: number } | null>(null)
  const percent = (value: number) => (value / track.max) * 100 + '%'

  function move(e: PointerEvent<HTMLDivElement>) {
    const active = drag.current
    if (!active || active.id !== e.pointerId || disabled) return
    const box = scale.current!.getBoundingClientRect()
    const day = ((e.clientX - box.left - active.offset) / box.width) * track.max
    onChange(track.at(active.field, day))
  }

  function begin(e: PointerEvent<HTMLDivElement>) {
    if (disabled || e.button !== 0 || !e.isPrimary) return
    e.preventDefault()
    const box = scale.current!.getBoundingClientRect()
    const gap = parseFloat(getComputedStyle(e.currentTarget).getPropertyValue('--thumb-gap'))
    const x = e.clientX - box.left
    const fromDistance = x - (track.from / track.max) * box.width
    const toDistance = x - (track.to / track.max) * box.width - gap
    const first = Math.abs(fromDistance) <= Math.abs(toDistance)
    const distance = first ? fromDistance : toDistance
    const grab = Math.abs(distance) <= gap / 2 ? distance : 0
    drag.current = { id: e.pointerId, field: first ? 'from' : 'to', offset: (first ? 0 : gap) + grab }
    e.currentTarget.setPointerCapture(e.pointerId)
    const input = first ? start : end
    input.current!.focus({ preventScroll: true })
    if (!grab) move(e)
  }

  return (
    <div
      className="date-rail"
      role="group"
      aria-label="Public game dates"
      aria-disabled={disabled}
      onPointerDown={begin}
      onPointerMove={move}
      onLostPointerCapture={() => { drag.current = null }}
    >
      <div ref={scale} className="date-scale">
        <div className="date-selection" style={{ left: percent(track.from), right: percent(track.max - track.to) }} />
        {(['from', 'to'] as const).map((field) => (
          <span key={field} className="date-thumb" style={{ left: percent(track[field]) }}>
            <input
              ref={field === 'from' ? start : end}
              type="range"
              aria-label={field === 'from' ? 'Start date' : 'End date'}
              aria-valuetext={query[field] + ' UTC'}
              aria-describedby={rule + ' ' + rule + '-bounds'}
              min={field === 'from' ? 0 : track.from}
              max={field === 'from' ? track.to : track.max}
              step={1}
              value={track[field]}
              disabled={disabled}
              onChange={(e) => onChange(track.at(field, e.target.valueAsNumber))}
            />
          </span>
        ))}
      </div>
    </div>
  )
}
