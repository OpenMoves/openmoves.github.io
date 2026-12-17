import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as engine from '../src/engine/analysis'
import { parsePgn } from '../src/pgn/parse'
import type { Color } from '../src/pgn/types'
import { buildRepertoire, setMove, visibleBranches, type Repertoire } from '../src/repertoire'
import { ReviewScreen } from '../src/ui/ReviewScreen'

vi.hoisted(() => vi.stubGlobal('localStorage', undefined))

function view(rep: Repertoire, color: Color = 'w') {
  return renderToStaticMarkup(
    createElement(ReviewScreen, {
      doc: { slot: { color }, fileName: 'Lines.pgn', hash: 'test', rep, warnings: [] },
      color,
      initial: null,
      onBack: () => {},
    }),
  )
}

describe('Reduce navigation', () => {
  beforeAll(() => {
    // The external engine subscription only runs in a browser.
    vi.spyOn(engine, 'useAnalysis').mockReturnValue(engine.analysis)
  })
  afterAll(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('offers Practice directly for a single line, without empty navigation or filters', () => {
    const html = view(buildRepertoire(parsePgn('1.e4 e5 2.Nf3 *').games))
    expect(html).toContain('class="btn primary">Add to my repertoire')
    expect(html).toContain('class="btn">Download PGN')
    expect(html).not.toContain('Next position')
    expect(html).not.toContain('Filter by side')
    expect(html).not.toContain('Review order')
  })

  it('only shows a separate jump when Next would go to a previously viewed position', () => {
    const rep = buildRepertoire(parsePgn('1.e4 (1.d4 d5) e5 (1...c5) 2.Nf3 (2.Bc4) *').games)
    const [first, second] = visibleBranches(rep, 'all', 'w', 'depth')
    first.reviewed = true
    const html = view(rep)
    expect(html).toContain('class="btn primary">Add to my repertoire')
    expect(html).toContain('class="btn">Download PGN')
    expect(html).toContain('Only this')
    expect(html).not.toContain('Main line only')
    expect(html).not.toContain('Next unreviewed')
    second.reviewed = true
    expect(view(rep)).toContain('Next unreviewed')
  })

  it('explains why Practice is unavailable and leaves editing controls intact', () => {
    const rep = buildRepertoire(parsePgn('1.e4 (1.d4) *').games)
    expect(view(rep, 'b')).toContain('No playable moves for Black')
    for (const move of rep.roots[0].children) setMove(rep, move, false)
    const html = view(rep)
    expect(html).toContain('No moves kept')
    expect(html).toContain('disabled="">Add to my repertoire')
    expect(html).toContain('Keep all')
  })
})
