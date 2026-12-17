import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as engine from '../src/engine/analysis'
import { parsePgn } from '../src/pgn/parse'
import type { Color } from '../src/pgn/types'
import { buildRepertoire, setMove, visibleBranches, type Repertoire } from '../src/repertoire'
import type { Score } from '../src/engine/uci'
import { ReviewScreen, type ReviewPosition } from '../src/ui/ReviewScreen'

vi.hoisted(() => vi.stubGlobal('localStorage', undefined))

function view(rep: Repertoire, color: Color = 'w', initial: ReviewPosition | null = null) {
  return renderToStaticMarkup(
    createElement(ReviewScreen, {
      doc: { slot: { color }, fileName: 'Lines.pgn', hash: 'test', rep, warnings: [] },
      color,
      initial,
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
    const rep = buildRepertoire(parsePgn('1.e4 (1.d4 d5) e5 (1...c5) 2.Nf3 (2.Bc4) Nc6 3.Bb5 (3.Bc4) *').games)
    const [first, second] = visibleBranches(rep, 'mine', 'w', 'depth')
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

  it.each(['w', 'b'] as const)('defaults to the moving side and respects resumed filters for %s', color => {
    const rep = buildRepertoire(parsePgn('1.e4 (1.d4) e5 (1...c5) 2.Nf3 (2.Bc4) Nc6 (2...d6) *').games)
    const fresh = view(rep, color)
    expect(fresh).toContain('aria-checked="true">My moves')
    expect(fresh).toContain('Your move')
    const opposite = visibleBranches(rep, 'theirs', color)[1]
    for (const filter of ['all', 'theirs'] as const) {
      const html = view(rep, color, { filter, currentId: opposite.id, atEnd: false })
      expect(html).toContain('aria-checked="true">' + (filter === 'all' ? 'All' : 'Opponent’s moves'))
      expect(html).toContain('Opponent’s move')
    }
    expect(view(rep, color, { filter: 'mine', currentId: opposite.id, atEnd: false })).toContain('Your move')
  })

  it('ranks finished individual scores independently of an outside recommendation, for either turn', () => {
    const rep = buildRepertoire(parsePgn('1.e4 (1.d4) e5 (1...c5) *').games)
    const mock = vi.spyOn(engine.analysis, 'get')
    const old = engine.analysis.status
    engine.analysis.status = 'ready'
    const highlighted = (
      color: Color,
      scores: Score[],
      { done = true, outside = false, shallow = false, bestDone = true, stale = false } = {},
    ) => {
      const node = visibleBranches(rep, 'mine', color)[0]
      const { moves, fen } = engine.targetOf(node)
      const depth = engine.analysis.depth
      mock.mockReturnValue({
        moves: new Map(scores.map((score, i) => [
          moves[i], { uci: moves[i], score, depth: shallow && i === 0 ? depth - 1 : depth },
        ])),
        movesDone: done, bestDone: done && bestDone, fen: stale ? 'other position' : fen, turn: color,
        best: outside
          ? { uci: color === 'w' ? 'g1f3' : 'e7e6', san: color === 'w' ? 'Nf3' : 'e6', score: { mate: color === 'w' ? 1 : -1 }, depth }
          : { uci: moves[0], san: 'e4', score: { cp: 500 }, depth },
      })
      const html = view(rep, color)
      const matches = [...html.matchAll(/class="btn tiny engine-best"[^>]*title="Keep only ([^"]*)"/g)]
      if (outside && done && scores.length) {
        expect(html).toContain('Outside repertoire')
        expect(html).not.toContain('q-best')
        if (matches.length) expect(html).toContain('Stockfish’s top choice among these moves')
      } else if (bestDone) expect(matches.length).toBe((html.match(/q-best/g) ?? []).length)
      return matches.map(m => m[1].split(' ')[0])
    }
    try {
      expect(highlighted('w', [])).toEqual([])
      expect(highlighted('w', [{ cp: 12 }])).toEqual([])
      expect(highlighted('w', [{ cp: 15 }, { cp: 35 }], { done: false })).toEqual([])
      expect(highlighted('w', [{ cp: 15 }, { cp: 35 }])).toEqual(['1.d4'])
      expect(highlighted('b', [{ cp: -35 }, { cp: 12 }])).toEqual(['1…e5'])
      expect(highlighted('w', [{ cp: 30 }, { cp: 30 }])).toEqual(['1.e4', '1.d4'])
      expect(highlighted('b', [{ mate: -3 }, { mate: -2 }])).toEqual(['1…c5'])
      expect(highlighted('w', [{ mate: -2 }, { mate: -6 }])).toEqual(['1.d4'])
      expect(highlighted('w', [{ cp: 19 }, { cp: 17 }], { outside: true })).toEqual(['1.e4'])
      expect(highlighted('b', [{ cp: 19 }, { cp: 17 }], { outside: true })).toEqual(['1…c5'])
      expect(highlighted('b', [{ mate: -4 }, { mate: -2 }], { outside: true })).toEqual(['1…c5'])
      expect(highlighted('w', [{ mate: -2 }, { mate: -6 }], { outside: true })).toEqual(['1.d4'])
      expect(highlighted('w', [{ cp: 22 }, { cp: 22 }], { outside: true })).toEqual(['1.e4', '1.d4'])
      expect(highlighted('b', [{ cp: -33 }, { cp: -33 }], { outside: true })).toEqual(['1…e5', '1…c5'])
      expect(highlighted('w', [{ cp: 19 }, { cp: 17 }], { done: false, outside: true })).toEqual([])
      expect(highlighted('b', [{ cp: 19 }], { outside: true })).toEqual([])
      expect(highlighted('w', [{ cp: 19 }, { cp: 17 }], { outside: true, shallow: true })).toEqual([])
      expect(highlighted('w', [{ mate: 0 }, { cp: 10 }])).toEqual([])
      expect(highlighted('b', [{ cp: 12 }, { cp: NaN }])).toEqual([])
      expect(highlighted('w', [{ cp: 30 }, { cp: 27 }], { stale: true })).toEqual([])
      expect(highlighted('w', [{ cp: 30 }, { cp: 27 }], { bestDone: false })).toEqual(['1.e4'])
      engine.analysis.status = 'loading'
      expect(highlighted('w', [{ cp: 15 }, { cp: 35 }])).toEqual([])
    } finally {
      engine.analysis.status = old
      mock.mockRestore()
    }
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
