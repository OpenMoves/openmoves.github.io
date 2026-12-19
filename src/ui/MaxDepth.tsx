import { SegmentedControl } from '@mantine/core'
import { releaseFocus } from './NextButton'

/** The last move number to use, up to the deepest one: a slider with a few presets. Null is all moves. */
export function MaxDepth({ value, deepest, onChange }: {
  value: number | null
  deepest: number
  onChange(value: number | null): void
}) {
  const depth = Math.min(value ?? deepest, deepest)
  const presets = [...[3, 6, 8, 10, 15].filter((n) => n < deepest), deepest]
  const set = (n: number) => onChange(n >= deepest ? null : n)
  return (
    <div className="depth" onClick={(e) => releaseFocus(e.target as HTMLElement)}>
      <label>
        <span className="depth-label">
          Max depth
          <strong>Move {depth}</strong>
        </span>
        <input
          aria-label="Maximum move number"
          aria-valuetext={depth === deepest ? 'All moves' : 'Up to move ' + depth}
          type="range"
          min={1}
          max={deepest}
          value={depth}
          disabled={deepest === 1}
          onChange={(e) => set(Number(e.target.value))}
        />
      </label>
      <SegmentedControl aria-label="Depth presets" value={String(depth)} onChange={(n) => set(Number(n))}
        data={presets.map((n) => ({ value: String(n), label: n === deepest ? 'All moves' : String(n) }))} />
    </div>
  )
}
