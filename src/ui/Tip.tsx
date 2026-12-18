import { Tooltip } from '@mantine/core'
import type { ReactNode } from 'react'
import './tip.css'

/** A circled "!" that explains a setting while it is pointed at, focused or tapped. */
export function Tip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip label={children} multiline maw="18rem" position="bottom-start" events={{ hover: true, focus: true, touch: true }}>
      <button type="button" className="tip-button" aria-label={label}>!</button>
    </Tooltip>
  )
}
