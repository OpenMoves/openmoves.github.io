import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { parsePgn } from '../src/pgn/parse'
import { buildDeck } from '../src/practice/deck'
import { buildLines } from '../src/practice/lines'
import { answer } from '../src/practice/srs'
import { Trainer } from '../src/practice/Trainer'
import { buildRepertoire } from '../src/repertoire'
import { DEFAULT_PRACTICE } from '../src/storage/slots'

const rep = buildRepertoire(
  parsePgn(`[Event "Play Nf3"]
{Start with e4.} 1.e4 (1.d4 d5) e5 {Play the knight.} 2.Nf3 {Develop with tempo.} (2.Bc4) *
[Event "Play d4"]
1.e4 e6 2.d4 *`).games,
)
const deck = buildDeck(buildLines(rep, { color: 'w', chapters: null, maxMove: null }), null)

it.each(['review', 'warm-up', 'unguided new'])('hides titles, notes and alternatives during %s', (mode) => {
  const first = deck.find((item) => item.move.san === 'Nf3')!
  const settings = {
    ...DEFAULT_PRACTICE,
    showNew: false,
    replayScope: 'skip',
    newMoveStart: mode === 'warm-up' ? 'play' : 'skip',
  } as const
  const progress = mode === 'review' ? { [first.key]: answer(undefined, 'learned', 0) } : {}
  const html = renderToStaticMarkup(
    createElement(Trainer, {
      color: 'w',
      deck,
      deepest: 2,
      session: { mode: 'target', items: [first] },
      settings,
      progress,
      saveFailed: false,
      doc: { slot: { color: 'w' }, fileName: '1.e4 e5 2.Nf3.pgn', hash: '', rep, warnings: [], settings, progress },
      onAnswer() {},
      onContinue() {},
      onSettings() {},
      onSave: async () => true,
      onExit() {},
    }),
  )
  expect(html).toMatch(/<nav class="tabs" aria-label="Tools">.*?href="#\/practice" aria-current="page">Practice.*?href="#\/games">Review mistakes.*?href="#\/reduce">Reduce/s)
  // Named chapters are still available in the player's settings.
  const question = html.match(/<section class="card drill-task".*?<\/section>/s)?.[0]
  expect(question).toContain('White to move')
  expect(question).not.toContain('Nf3')
  expect(question).not.toMatch(/d4|Bc4|Start with e4|Play the knight/)
  expect(question).not.toContain('Develop with tempo')
  expect(html).not.toContain('1.e4 e5 2.Nf3')
})
