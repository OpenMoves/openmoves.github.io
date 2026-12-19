import { SegmentedControl } from '@mantine/core'

/** Two or three ways of doing something, of which one is on. `wide`: as wide as its column, for the switch under the page's modes. */
export function Segments<T extends string>({ label, value, options, onChange, wide, className = '' }: {
  label: string
  value: T
  options: readonly (readonly [T, string])[]
  onChange(value: T): void
  wide?: boolean
  className?: string
}) {
  return (
    <SegmentedControl className={className + (wide ? ' wide-switch' : '')} fullWidth={wide} aria-label={label} value={value} onChange={(value) => onChange(value as T)}
      data={options.map(([value, label]) => ({ value, label }))} />
  )
}

/** Learn, or a second mode beside it: Quiz in Review, Practice in Study. */
export function ModeSwitch({ second, on, onChange }: { second: string; on: boolean; onChange(on: boolean): void }) {
  return (
    <Segments className="game-mode" label="Mode" options={[['Learn', 'Learn'], [second, second]]} value={on ? second : 'Learn'}
      onChange={(mode) => onChange(mode === second)} />
  )
}
