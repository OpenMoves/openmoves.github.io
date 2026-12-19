import type { ParseWarning } from '../pgn/types'
import { plural } from './format'

/** What went wrong, read out when it appears. */
export function ErrorText({ error }: { error: string }) {
  return error && <p className="error" role="alert">{error}</p>
}

function Warning({ warning }: { warning: ParseWarning }) {
  return (
    <>
      {warning.game != null && <span className="muted">Game {warning.game} · </span>}
      {warning.line != null && <span className="muted">Line {warning.line} · </span>}
      {warning.message}
    </>
  )
}

/**
 * Keep the first skipped continuation or game visible, even when a minor warning came first.
 * onReplace: a partial import offers the repertoire's Replace, for a corrected file.
 */
export function Warnings({ warnings, onReplace }: { warnings: ParseWarning[]; onReplace?(): void }) {
  if (!warnings.length) return null
  const [primary, ...skipped] = warnings.filter((w) => w.skipped)
  const rest = primary ? skipped.concat(warnings.filter((w) => !w.skipped)) : warnings
  return (
    <div className={primary ? 'warnings partial' : 'warnings'} role={primary ? 'alert' : undefined}>
      {primary && (
        <>
          <strong>Partial PGN import</strong>
          <p>
            <Warning warning={primary} />
          </p>
          {onReplace && (
            <p>
              <button type="button" className="link" onClick={onReplace}>
                Replace with a corrected PGN…
              </button>
            </p>
          )}
        </>
      )}
      {rest.length > 0 && (
        <details>
          <summary>{plural(rest.length, primary ? 'more warning' : 'PGN warning')}</summary>
          <ul>
            {rest.slice(0, 100).map((warning, i) => (
              <li key={i}>
                <Warning warning={warning} />
              </li>
            ))}
            {rest.length > 100 && <li className="muted">…and {rest.length - 100} more</li>}
          </ul>
        </details>
      )}
    </div>
  )
}
