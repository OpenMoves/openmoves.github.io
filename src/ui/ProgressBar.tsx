/** How far something is: `value` of `max`. */
export function ProgressBar({ label, value, max, className = '' }: { label: string; value: number; max: number; className?: string }) {
  return (
    <div className={'progress ' + className} role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <div style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
    </div>
  )
}
