import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import type { ParseWarning } from '../src/pgn/types'
import { Warnings } from '../src/ui/Warnings'

function render(warnings: ParseWarning[]) {
  return renderToStaticMarkup(createElement(Warnings, { warnings }))
}

describe('partial PGN imports', () => {
  it('keeps the legal prefix and shows the skipped line without expanding anything', () => {
    const { games, warnings } = parsePgn('1. e4 e5 2. Qz9')
    const e4 = games[0].root.children[0]
    expect(e4.san).toBe('e4')
    expect(e4.children[0]).toMatchObject({ san: 'e5', children: [] })
    expect(warnings).toMatchObject([{ skipped: 'line', line: 1, game: 1 }])
    const html = render(warnings)
    expect(html).toContain('role="alert"')
    expect(html).toContain('Partial PGN import')
    expect(html).toContain('Qz9')
    expect(html).toContain('1.e4 e5')
    expect(html).toContain('Skipped the rest of this line.')
    expect(html).not.toContain('<details')
  })

  it('prioritizes skipped moves and games over minor syntax issues without losing later games', () => {
    const { games, warnings } = parsePgn('1.e4 ) e5 (1...c5 2.Qz9 d6) 2.Nf3 *\n[Variant "Atomic"]\n1.e4 *\n1.d4 *')
    expect(games.map((game) => game.root.children[0].san)).toEqual(['e4', 'd4'])
    expect(games[0].root.children[0].children[0].children[0].san).toBe('Nf3')
    expect(warnings.map((warning) => warning.skipped)).toEqual([undefined, 'line', 'game'])
    const [visible, additional] = render(warnings).split('<details>')
    expect(visible).toContain('Qz9')
    expect(visible).toContain('1.e4 c5')
    expect(additional).toContain('2 more warnings')
    expect(additional).toContain('Atomic')
    expect(additional).toContain('Ignored an unexpected')
    expect(additional).not.toContain('Qz9')
  })

  it('flags a skipped game with an invalid starting position', () => {
    const { games, warnings } = parsePgn('[FEN "invalid"]\n1.e4 *\n1.d4 *')
    expect(games).toHaveLength(1)
    expect(warnings).toMatchObject([{ skipped: 'game', game: 1 }])
    expect(render(warnings)).toContain('Skipped game with invalid FEN')
  })

  it('avoids alerts for harmless warnings and renders nothing for clean imports', () => {
    const html = render(parsePgn('1.e4 e5 (1...c5 2.Nf3').warnings)
    expect(html).not.toContain('role="alert"')
    expect(html).toContain('<summary>1 PGN warning</summary>')
    expect(render(parsePgn('1.e4 e5 *').warnings)).toBe('')
  })
})
