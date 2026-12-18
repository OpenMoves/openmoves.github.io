import { expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { buildRepertoire, moveComments } from '../src/repertoire'
const shown = (text: string) => moveComments(buildRepertoire(parsePgn(`1. e4 { ${text} } *`).games).roots[0].pos.moves[0])[0]
it.each([
  ['developing the g1 -Knight. He can meet Ng1 - f3 with Ng8 - f6 .', 'developing the g1-Knight. He can meet Ng1-f3 with Ng8-f6.'],
  ['we play 2... c6 against 2. c4 .', 'we play 2... c6 against 2. c4.'],
  ['play ... e6 or ...c5 - a good plan, with -0.5 or -+ or - + !', 'play ... e6 or ...c5 - a good plan, with -0.5 or -+ or - +!'],
  ['After e4 - the main move - Black has ...d5', 'After e4 - the main move - Black has ...d5'],
])('%s', (a, b) => expect(shown(a)).toBe(b))
