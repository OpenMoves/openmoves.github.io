// Pieces shared by Review's result pages: the board shown before there's a position, and the
// label of one game in a list.

import type { ReactNode } from 'react'
import { START_FEN, type Color } from '../pgn/types'
import type { PracticeSettings } from '../storage/slots'
import { Board } from '../ui/Board'
import { EngineArea, EvalFrame } from '../ui/Evaluation'
import { sideName } from '../ui/format'
import type { GameRow } from './gameCheck'
import { providers } from './gameSources'

export function gameLabel(row: GameRow) {
  const players = row.white || row.black ? ' · ' + (row.white || '?') + ' – ' + (row.black || '?') : ''
  const date = row.date === 'Date unknown' || /\d/.test(row.date) ? ' · ' + row.date : ''
  return (row.provider ? providers[row.provider] + ' · ' : '') + 'Game ' + row.number + players + date
}

/** notices: warnings and errors, shown below the board. actions: controls after the status. */
export function StartingBoard({ color, settings, notices, actions, children }: {
  color: Color; settings?: PracticeSettings; notices?: ReactNode; actions?: ReactNode; children: ReactNode
}) {
  return (
    <div className="review-placeholder">
      <EvalFrame area="analysis" fen={START_FEN} orientation={color}>
        <Board fen={START_FEN} orientation={color} coordinates={settings?.coordinates}
          label={`Starting position · ${sideName(color)} at bottom`} />
      </EvalFrame>
      <section className="card engine-card">
        <EngineArea area="analysis" fen={START_FEN} place="top" />
      </section>
      {children && <div className="muted" role="status">{children}</div>}
      {actions}
      {notices}
    </div>
  )
}
