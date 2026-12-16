import { useState } from 'react'
import type { ParseWarning } from '../pgn/types'
import { plural } from './format'

/** Problems found while reading the file (moves skipped etc.), folded away by default. */
export function Warnings({ warnings }: { warnings: ParseWarning[] }) {
  const [open, setOpen] = useState(false)
  if (!warnings.length) return null
  return (
    <div className="warnings">
      <button className="link" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        ⚠ {open ? 'Hide' : 'Show'} {plural(warnings.length, 'PGN warning')}
      </button>
      {open && (
        <ul>
          {warnings.slice(0, 100).map((w, i) => (
            <li key={i}>
              {w.game != null && <span className="muted">Game {w.game} · </span>}
              {w.line != null && <span className="muted">line {w.line} · </span>}
              {w.message}
            </li>
          ))}
          {warnings.length > 100 && <li className="muted">…and {warnings.length - 100} more</li>}
        </ul>
      )}
    </div>
  )
}
