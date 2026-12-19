import { createElement } from 'react'
import { expect, it } from 'vitest'
import { buildDeck } from '../src/practice/deck'
import { buildLines } from '../src/practice/lines'
import { answer } from '../src/practice/srs'
import { Trainer } from '../src/practice/Trainer'
import { DEFAULT_PRACTICE } from '../src/storage/slots'
import { renderPage } from './render'
import { repertoire } from './books'

const rep = repertoire(`[Event "Play Nf3"]
{Start with e4.} 1.e4 (1.d4 d5) e5 {Play the knight.} 2.Nf3 {Develop with tempo.} (2.Bc4) *
[Event "Play d4"]
1.e4 e6 2.d4 *`)
const deck = buildDeck(buildLines(rep, { color: 'w', chapters: null, maxMove: null }), null)

it.each(['review', 'warm-up', 'unguided new'])('hides titles, notes and alternatives during %s', (mode) => {
  const first = deck.find((item) => item.move.san === 'Nf3')!
  const settings = {
    ...DEFAULT_PRACTICE,
    showNew: false,
    replayScope: 'skip',
    newMoveStart: mode === 'warm-up' ? 'play' : 'skip',
  } as const
  const e4 = answer(undefined, 'right', Date.now())
  const progress = { [deck[0].key]: e4, ...mode === 'review' && { [first.key]: answer(undefined, 'learned', 0) } }
  const html = renderPage(
    createElement(Trainer, {
      color: 'w',
      deck: [deck[0], first],
      settings,
      progress,
      doc: { slot: { color: 'w' }, fileName: 'Mine.pgn', hash: '', rep, warnings: [], settings, progress },
      onAnswer() {},
      onSettings() {},
      onSave: async () => true, onReduce: async () => {},
      onPractice() {},
      ways: null, end: null, children: null,
    }),
  )
  expect(html).toMatch(/<nav class="tabs" aria-label="Tools">.*?href="#\/practice" aria-current="page">Study.*?href="#\/games">Review mistakes.*?href="#\/reduce">Reduce/s)
  // Named chapters are still available in the player's settings.
  const question = html.match(/<section class="card drill-task".*?<\/section>/s)?.[0].replace(/ class="[^"]*"/g, '')
  expect(question).toContain('White to move')
  expect(question).not.toContain('Nf3')
  expect(question).not.toMatch(/d4|Bc4|Start with e4|Play the knight/)
  expect(question).not.toContain('Develop with tempo')
})
