import './modeSwitch.css'

/** Learn, or a second mode beside it: Quiz in Review, Practice in Study. */
export function ModeSwitch({ second, on, onChange }: { second: string; on: boolean; onChange(on: boolean): void }) {
  return (
    <div role="group" aria-label="Mode" className="game-mode">
      {['Learn', second].map((label, i) => (
        <label key={label}>
          <input type="radio" name="game-mode" value={label} checked={on === (i === 1)} onChange={() => onChange(i === 1)} />
          {label}
        </label>
      ))}
    </div>
  )
}
