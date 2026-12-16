// The parts every page shares: the header with the two tools, and the footer with credits.

import type { ReactNode } from 'react'
import { routeHref, type Page } from '../router'
import { Logo } from './Logo'

export function AppHeader({ page, children }: { page: Page; children?: ReactNode }) {
  return (
    <header className="app-head">
      <a className="brand" href={routeHref({ page, color: null })} aria-label="OpenUp, start page">
        <Logo />
        <span>OpenUp</span>
      </a>
      <nav className="tabs" aria-label="Tools">
        <a href={routeHref({ page: 'practice', color: null })} aria-current={page === 'practice' ? 'page' : undefined}>
          Practice
        </a>
        <a href={routeHref({ page: 'reduce', color: null })} aria-current={page === 'reduce' ? 'page' : undefined}>
          Reduce
        </a>
      </nav>
      {children}
    </header>
  )
}

export function Footer({ children }: { children?: ReactNode }) {
  return (
    <footer className="footer">
      {children}
      <details>
        <summary>Credits</summary>
        <div>
          Analysis by{' '}
          <a href="https://github.com/official-stockfish/Stockfish" target="_blank" rel="noreferrer">
            Stockfish
          </a>{' '}
          (
          <a href="https://github.com/nmrugg/stockfish.js" target="_blank" rel="noreferrer">
            stockfish.js
          </a>
          , <a href="./engine/COPYING.txt">GPLv3</a>)
        </div>
        <div>
          Practice board by{' '}
          <a href="https://github.com/lichess-org/chessground" target="_blank" rel="noreferrer">
            Lichess Chessground
          </a>{' '}
          (<a href="https://github.com/lichess-org/chessground#license" target="_blank" rel="noreferrer">GPLv3+</a>)
        </div>
        <div>
          Chess pieces by{' '}
          <a href="https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces/Standard" target="_blank" rel="noreferrer">
            Cburnett
          </a>
          , <a href="https://creativecommons.org/licenses/by-sa/3.0/" target="_blank" rel="noreferrer">CC BY-SA 3.0</a>
        </div>
      </details>
    </footer>
  )
}
