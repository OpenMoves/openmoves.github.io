// The parts every page shares: the header with the tools, and the footer with credits.

import type { MouseEventHandler } from 'react'
import type { Color } from '../pgn/types'
import { routeHref, useRoute, type Page } from '../router'
import { sideName } from './format'
import { Logo } from './Logo'
import '../pages/data.css'

/** onNavigate: runs before any link here is followed, e.g. to keep unsaved edits. */
export function AppHeader({ page, onNavigate }: {
  page: Page
  onNavigate?: MouseEventHandler<HTMLAnchorElement>
}) {
  // A Practice address shows this header while it loads. Name Practice there too.
  const route = useRoute()
  const practice = page === 'practice' && route.quiz ? routeHref(route) : undefined
  return (
    <header className="app-head">
      <a className="brand" href={routeHref({ page: page === 'data' ? 'practice' : page, color: null })} aria-label="OpenMoves, start page"
        onClick={onNavigate}>
        <Logo />
        <span>OpenMoves</span>
      </a>
      <ToolNav page={page} practice={practice} onNavigate={onNavigate} />
    </header>
  )
}

/** The side a session or review is for, with its king. */
export function SideChip({ color, title }: { color: Color; title?: string }) {
  return (
    <span className="side-chip" title={title}>
      <svg viewBox="0 0 40 40" width="18" height="18" aria-hidden="true">
        <use href={`#op-${color}k`} />
      </svg>
      {sideName(color)}
    </span>
  )
}

/**
 * practice: the address of the Practice quiz on screen. Practice is a separate experience
 * from Study, so while it is open it has its own highlighted tab and Study is not current.
 */
export function ToolNav({
  page,
  practice,
  onNavigate,
}: {
  page: Page
  practice?: string
  onNavigate?: MouseEventHandler<HTMLAnchorElement>
}) {
  return (
    <>
      <nav className="tabs" aria-label="Tools">
        <a
          onClick={onNavigate}
          href={routeHref({ page: 'practice', color: null })}
          aria-current={page === 'practice' && !practice ? 'page' : undefined}
        >
          Study
        </a>
        {practice && (
          <a onClick={onNavigate} href={practice} aria-current="page">
            Practice
          </a>
        )}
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

/**
 * The first stop for keyboard and screen-reader users, shown only while focused. It moves focus
 * past the header to the page's content: the question during a Study or Practice session,
 * otherwise the main area. Focus moves in code, since a #fragment would change the page.
 */
export function SkipLink() {
  const route = useRoute()
  return (
    <a
      className="skip-link"
      href={routeHref(route)}
      onClick={(event) => {
        const main = document.querySelector('main')
        const target = main?.querySelector<HTMLElement>('.drill-task') ?? main
        if (!target) return
        event.preventDefault()
        if (!target.hasAttribute('tabindex')) target.tabIndex = -1
        target.classList.add('skip-target')
        target.focus()
      }}
    >
      Skip to main content
    </a>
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
      <a href="https://github.com/OpenMoves/openmoves.github.io" target="_blank" rel="noreferrer">Source code</a>
      <details>
        <summary>Credits</summary>
        <div className="credits">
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
            Interactive board by{' '}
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
        </div>
      </details>
    </footer>
  )
}
