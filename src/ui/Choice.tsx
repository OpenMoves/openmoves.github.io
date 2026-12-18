import { NativeSelect } from '@mantine/core'
import { useId, type ReactNode } from 'react'

export type Option<T> = readonly [T, string]

/** A setting in one row: its name, then a list to choose from. */
export function Choice<T extends string | number>({ label, value, options, change, disabled, tip }: {
  label: ReactNode
  value: T
  options: readonly Option<T>[]
  change(v: T): void
  disabled?: boolean
  /** A Tip next to the name, or another control before the list. */
  tip?: ReactNode
}) {
  const id = useId()
  return (
    <div className="training-option">
      <span className="training-label"><label htmlFor={id}>{label}</label>{tip}</span>
      <NativeSelect id={id} value={value} disabled={disabled} data={options.map(([id, text]) => ({ value: String(id), label: text }))}
        onChange={(e) => {
          const option = options[e.currentTarget.selectedIndex]
          if (option) change(option[0])
        }} />
    </div>
  )
}
