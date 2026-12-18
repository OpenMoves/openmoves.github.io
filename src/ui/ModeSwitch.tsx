import { SegmentedControl } from '@mantine/core'

/** Learn, or a second mode beside it: Quiz in Review, Practice in Study. */
export function ModeSwitch({ second, on, onChange }: { second: string; on: boolean; onChange(on: boolean): void }) {
  return (
    <SegmentedControl className="game-mode" aria-label="Mode" data={['Learn', second]} value={on ? second : 'Learn'}
      onChange={(mode) => onChange(mode === second)} />
  )
}
