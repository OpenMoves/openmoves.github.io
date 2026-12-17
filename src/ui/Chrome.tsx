// The parts every page shares: the header with the tools, and the footer with credits.

import type { MouseEventHandler, ReactNode } from 'react'
import { routeHref, type Page } from '../router'
import { Logo } from './Logo'
import '../pages/data.css'

export function AppHeader({ page, children }: { page: Page; children?: ReactNode }) {
  return (
    <header className="app-head">
      <a className="brand" href={routeHref({ page: page === 'data' ? 'practice' : page, color: null })} aria-label="OpenMoves, start page">
        <Logo />
        <span>OpenMoves</span>
      </a>
      <ToolNav page={page} />
      {children}
    </header>
  )
}

export function ToolNav({ page, onNavigate }: { page: Page; onNavigate?: MouseEventHandler<HTMLAnchorElement> }) {
  return (
    <>
      <nav className="tabs" aria-label="Tools">
        <a onClick={onNavigate} href={routeHref({ page: 'practice', color: null })} aria-current={page === 'practice' ? 'page' : undefined}>
          Practice
        </a>
        <a onClick={onNavigate} href={routeHref({ page: 'games', color: null })} aria-current={page === 'games' ? 'page' : undefined}>
          Review mistakes
        </a>
        <a onClick={onNavigate} href={routeHref({ page: 'reduce', color: null })} aria-current={page === 'reduce' ? 'page' : undefined}>
          Reduce
        </a>
      </nav>
      <a className="data-entry" href={routeHref({ page: 'data', color: null })} onClick={onNavigate}
        aria-current={page === 'data' ? 'page' : undefined} aria-label="Your data" title="Your data">
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
          <ellipse cx="8" cy="3.75" rx="5.25" ry="2" />
          <path d="M2.75 3.75v8.5c0 1.1 2.35 2 5.25 2s5.25-.9 5.25-2v-8.5M2.75 8c0 1.1 2.35 2 5.25 2s5.25-.9 5.25-2" />
        </svg>
        <span>Your data</span>
      </a>
    </>
  )
}

export function Footer() {
  return (
    <footer className="footer">
      <span>
        By{' '}
        <a href="https://smanahian.com/" target="_blank" rel="noreferrer">
          S M A Nahian
        </a>
      </span>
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
