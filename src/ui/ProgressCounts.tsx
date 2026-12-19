interface Part {
  n: number
  label: string
  /** What the number means, for a label too short to say it. */
  title?: string
  /** Its colour in the number and the bar: green, amber or blue. Without one it is still to do. */
  tone?: 'learned' | 'due' | 'several'
}

/** How much of `total` each part is, from the left. The rest is still to do. */
function PartsBar({ parts, total }: { parts: Part[]; total: number }) {
  return (
    <div
      className="progress stacked"
      role="img"
      aria-label={parts.map(({ n, label }, i) => (i ? `${n} ${label}` : `${n} of ${total} ${label}`)).join(', ')}
    >
      {parts.map(({ n, label, tone }) => <div key={label} className={tone} style={{ width: `${(n / (total || 1)) * 100}%` }} />)}
    </div>
  )
}

/** Study's progress over a selection of moves. */
export function LearnBar({ counts }: { counts: { total: number; due: number; learned: number } }) {
  return (
    <PartsBar total={counts.total}
      parts={[{ n: counts.learned, label: 'up to date', tone: 'learned' }, { n: counts.due, label: 'due', tone: 'due' }]} />
  )
}

/** A Progress card's numbers, which add up to the total, above one bar of them, green first. */
export function ProgressCounts({ parts, live = false }: { parts: Part[]; live?: boolean }) {
  const done = parts.filter(({ tone }) => tone)
  return (
    <>
      <div className="counts" aria-live={live ? 'polite' : 'off'}>
        {parts.map(({ n, label, title, tone }) => (
          <span key={label} className={`count${tone ? ` ${tone}` : ''}`} title={title}>
            <strong>{n.toLocaleString()}</strong> {label}
          </span>
        ))}
      </div>
      <PartsBar total={parts.reduce((sum, { n }) => sum + n, 0)}
        parts={[...done.filter(({ tone }) => tone === 'learned'), ...done.filter(({ tone }) => tone !== 'learned')]} />
    </>
  )
}
