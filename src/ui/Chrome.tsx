// The parts every page shares: the header with the tools, and the footer with credits.

import type { MouseEventHandler, ReactNode } from 'react'
import { routeHref, useRoute, type Page } from '../router'
import { Logo } from './Logo'
import '../pages/data.css'

const TOOLS: [Page, string][] = [['practice', 'Study'], ['games', 'Review mistakes'], ['reduce', 'Reduce']]

/**
 * onNavigate: runs before any link here is followed, e.g. to keep unsaved edits.
 * children: a board page's own controls, after the tools (below them on phones).
 */
export function AppHeader({ page, onNavigate, children }: {
  page: Page
  onNavigate?: MouseEventHandler<HTMLAnchorElement>
  children?: ReactNode
}) {
  const linkTo = (to: Page) => ({
    href: routeHref({ page: to, color: null }),
    'aria-current': page === to ? 'page' as const : undefined,
    onClick: onNavigate,
  })
  return (
    <header className="topbar">
      <a className="brand" href={routeHref({ page: page === 'data' ? 'practice' : page, color: null })} aria-label="OpenMoves, start page"
        onClick={onNavigate}>
        <Logo />
        <span>OpenMoves</span>
      </a>
      <nav className="tabs" aria-label="Tools">
        {TOOLS.map(([to, name]) => <a key={to} {...linkTo(to)}>{name}</a>)}
      </nav>
      <a className="data-entry" {...linkTo('data')} aria-label="Your data" title="Your data">
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" focusable="false">
          <ellipse cx="8" cy="3.75" rx="5.25" ry="2" />
          <path d="M2.75 3.75v8.5c0 1.1 2.35 2 5.25 2s5.25-.9 5.25-2v-8.5M2.75 8c0 1.1 2.35 2 5.25 2s5.25-.9 5.25-2" />
        </svg>
        <span>Your data</span>
      </a>
      {children && <div className="session-controls">{children}</div>}
    </header>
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

/** Opens in a new tab. */
function ExternalLink({ href, children }: { href: string; children: ReactNode }) {
  return <a href={href} target="_blank" rel="noreferrer">{children}</a>
}

export function Footer() {
  return (
    <footer className="footer">
      <span>
        By <ExternalLink href="https://smanahian.com/">S M A Nahian</ExternalLink>
      </span>
      <ExternalLink href="https://github.com/OpenMoves/openmoves.github.io">Source code</ExternalLink>
      <details>
        <summary>Credits</summary>
        <div className="credits">
          <div>
            Analysis by <ExternalLink href="https://github.com/official-stockfish/Stockfish">Stockfish</ExternalLink>{' '}
            (<ExternalLink href="https://github.com/nmrugg/stockfish.js">stockfish.js</ExternalLink>,{' '}
            <a href="./engine/COPYING.txt">GPLv3</a>)
          </div>
          <div>
            Interactive board by{' '}
            <ExternalLink href="https://github.com/lichess-org/chessground">Lichess Chessground</ExternalLink>{' '}
            (<ExternalLink href="https://github.com/lichess-org/chessground#license">GPLv3+</ExternalLink>)
          </div>
          <div>
            Chess pieces by{' '}
            <ExternalLink href="https://commons.wikimedia.org/wiki/Category:SVG_chess_pieces/Standard">Cburnett</ExternalLink>,{' '}
            <ExternalLink href="https://creativecommons.org/licenses/by-sa/3.0/">CC BY-SA 3.0</ExternalLink>
          </div>
        </div>
      </details>
    </footer>
  )
}
