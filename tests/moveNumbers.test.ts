import { describe, expect, it } from 'vitest'
import { exportPgn } from '../src/export'
import { parsePgn } from '../src/pgn/parse'
import { buildRepertoire, mainContinuation, setMove } from '../src/repertoire'
import { lineText, moveText } from '../src/ui/format'

const full = '1. e4 c6 2. d4 d5 3. e5 Bf5 4. f4 e6 5. Nf3 h5 6. Bd3 Nh6 7. O-O c5 *\n'
/** The same position after 4.f4, set up on its own and counted from 1. */
const idea = '[SetUp "1"]\n[FEN "rn1qkbnr/pp2pppp/2p5/3pPb2/3P1P2/8/PPP3PP/RNBQKBNR b KQkq - 0 1"]\n\n1... h5 2. Nf3 e6 3. Be2 *\n'
const files = [['after', full + '\n' + idea], ['before', idea + '\n' + full]] as const

describe('move numbers across chapters', () => {
  it.each(files)('follow the full line, with the set-up chapter %s it', (_, text) => {
    const choice = buildRepertoire(parsePgn(text).games).positions.find((p) => p.moves.length === 2)!
    expect(choice.ply).toBe(7)
    const shown = choice.moves.map((m) => `${moveText(m)} ${lineText(mainContinuation(m, 3).moves)}`)
    expect(shown.find((s) => s.startsWith('4…h5'))).toMatch(/^4…h5 5\.Nf3 e6 6\.B/)
    expect(shown.find((s) => s.startsWith('4…e6'))).toMatch(/^4…e6 5\.Nf3 h5 6\.B/)
  })

  it('stay as written when no other chapter reaches the position', () => {
    const [root] = buildRepertoire(parsePgn(idea).games).roots
    expect(moveText(root.children[0])).toBe('1…h5')
  })

  // The last file reaches the same positions a move later (e3 and then e4).
  const exported = [...files, ['lost tempo', '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 *\n\n1. e3 e5 2. e4 Nc6 3. Nf3 d6 *\n']] as const
  it.each(exported)('can be read back after an export: %s', (_, text) => {
    for (const mode of ['chapters', 'merged'] as const) {
      for (const off of [null, 0, 1]) {
        const rep = buildRepertoire(parsePgn(text).games)
        if (off !== null) setMove(rep, rep.positions.find((p) => p.moves.length === 2)!.moves[off], false)
        expect(parsePgn(exportPgn(rep, { mode, comments: true, nags: true }, 'x').text).warnings).toEqual([])
      }
    }
  })
})
